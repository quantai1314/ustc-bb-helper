import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../USTC-BB-Helper.user.js', import.meta.url), 'utf8');
const previewSource = await readFile(new URL('./preview.mjs', import.meta.url), 'utf8');
const prototypeArrayFrom = `
    function $A(iterable) {
        if (!iterable) return [];
        if ('toArray' in Object(iterable)) return iterable.toArray();
        var length = iterable.length || 0, results = new Array(length);
        while (length--) results[length] = iterable[length];
        return results;
    }
    Array.from = $A;
`;

function extractFunction(name, indent = 4) {
    const spaces = ' '.repeat(indent);
    const match = new RegExp(`^${spaces}(?:async )?function ${name}\\(`, 'm').exec(source);
    assert.ok(match, `userscript function ${name} must exist`);
    const boundary = `\n${spaces}}`;
    const end = source.indexOf(boundary, match.index);
    assert.ok(end > match.index, `userscript function ${name} must have a closing boundary`);
    return source.slice(match.index, end + boundary.length);
}

// 日期相关的函数和常量一起取出，按脚本原样执行。
const timeSource = [...source.matchAll(/^    const (?:HOUR|DAY|BEIJING) = .+;$/gm)].map(match => match[0]).join('\n')
    + ['dayStart', 'dateParts', 'monthDay', 'remaining', 'dueTone', 'groupTasks', 'parseDue', 'readDue'].map(name => '\n' + extractFunction(name)).join('');

function contextFor(name, bindings = {}, indent = 4) {
    const context = vm.createContext({ console, URL, ...bindings });
    vm.runInContext(prototypeArrayFrom, context);
    vm.runInContext(`const normalizeName = name => name.replace(/\\s+/g, ' ').trim();\n${extractFunction(name, indent)}`, context);
    return context;
}

const entry = (courseId, contentId, name) => ({
    courseId, contentId, name,
    link: `https://bb.fixture/webapps/assignment/uploadAssignment?course_id=${courseId}&content_id=${contentId}`,
});

test('fixture reproduces Prototype Array.from dropping Set and mapper', () => {
    const context = vm.createContext({});
    vm.runInContext(prototypeArrayFrom, context);
    const result = vm.runInContext(`(() => {
        let calls = 0;
        const values = Array.from(new Set(['course-a', 'course-b']), () => { calls++; });
        return { length: values.length, calls };
    })()`, context);
    assert.equal(result.length, 0);
    assert.equal(result.calls, 0);
});

test('preview enables the real compatibility shim and legacy zero seed', () => {
    const storage = {
        getItem(key) { return this[key] ?? null; },
        setItem(key, value) { this[key] = String(value); },
        removeItem(key) { delete this[key]; },
    };
    const context = vm.createContext({
        process: { env: { BB_PREVIEW_LEGACY_ZERO_CACHE: '1' } },
        URLSearchParams, baseCss: '', portalPath: '/portal',
        listUrl: id => `/list?course_id=${id}`, esc: text => String(text),
        localStorage: storage,
        location: { origin: 'https://bb.fixture', reload() {} },
        document: { getElementById: () => ({ addEventListener() {} }) },
    });
    const start = previewSource.indexOf('function shell(');
    const end = previewSource.indexOf('\nfunction portal(', start);
    assert.ok(start >= 0 && end > start);
    vm.runInContext(previewSource.slice(start, end), context);
    const html = context.shell('我的主页', '');
    const inlineScript = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
    assert.ok(inlineScript);
    vm.runInContext(inlineScript, context);
    assert.equal(vm.runInContext('Array.from(new Set([1])).length', context), 0);
    const cached = JSON.parse(storage.getItem('ustc-bb-portal'));
    assert.equal(cached.schema, undefined);
    assert.equal(cached.data._102_1.u, 0);
    assert.equal(cached.data._102_1.url, 'https://bb.fixture/list?course_id=_102_1');
});

test('batch dispatch and all callbacks survive Blackboard Prototype override', async () => {
    const entries = [entry('a', 'a1', '第一项'), entry('a', 'a2', '第二项'), entry('b', 'b1', '第三项')];
    const requested = [];
    const completed = [];
    const submitted = [];
    const context = contextFor('refreshStatuses', {
        queryGradeStatuses: async courseId => {
            requested.push(courseId);
            return new Map([['第一项', [2, null]], ['第二项', [1, null]], ['第三项', [5, '96 /100']]]);
        },
        queryStatus: async () => assert.fail('unique known batch results must not open assignment pages'),
        markSubmitted: (...args) => submitted.push(args),
    });
    await context.refreshStatuses(entries, (item, result) => completed.push([item.contentId, result[0]]));
    assert.deepEqual(requested.sort(), ['a', 'b']);
    assert.deepEqual(completed.sort(), [['a1', 2], ['a2', 1], ['b1', 5]]);
    assert.equal(submitted.length, entries.length);
});

test('duplicate titles fall back even when one duplicate is outside refresh subset', async () => {
    const allEntries = [entry('a', 'a1', '同名'), entry('a', 'a2', '同名')];
    const requested = [];
    const completed = [];
    const context = contextFor('refreshStatuses', {
        queryGradeStatuses: async () => new Map([['同名', [1, null]]]),
        queryStatus: async link => { requested.push(link); return [2, null]; },
        markSubmitted: () => {},
    });
    await context.refreshStatuses([allEntries[0]], (item, result) => completed.push(result[0]), allEntries);
    assert.deepEqual(requested, [allEntries[0].link]);
    assert.deepEqual(completed, [2]);
});

test('unavailable or ambiguous batch results fall back and report individual failures', async () => {
    const entries = [entry('a', 'a1', '缺失'), entry('a', 'a2', '不明确')];
    const requested = [];
    const completed = [];
    const context = contextFor('refreshStatuses', {
        queryGradeStatuses: async () => new Map([['不明确', null]]),
        queryStatus: async link => { requested.push(link); return link === entries[0].link ? [2, null] : [3, null]; },
        markSubmitted: () => {},
    });
    await context.refreshStatuses(entries, (item, result) => completed.push([item.contentId, result[0]]));
    assert.deepEqual(requested.sort(), entries.map(item => item.link).sort());
    assert.deepEqual(completed.sort(), [['a1', 2], ['a2', 3]]);
});

function countContext(refreshStatuses, fixtures, ignored = []) {
    const entries = [entry('a', 'a1', '第一项'), entry('a', 'a2', '第二项')];
    const requests = [];
    class FixtureDOMParser {
        parseFromString(page) {
            if (page?.doc) return page.doc;
            const links = page.frames || page;
            const anchors = links.map(item => ({ textContent: item.name, getAttribute: () => item.link }));
            const list = { children: anchors.map(a => ({ querySelector: () => a })) };
            return {
                querySelector: selector => selector.includes('content_listContainer') && !page.frames ? list : null,
                querySelectorAll: () => page.frames ? anchors : [],
            };
        }
    }
    const context = contextFor('countUnsubmitted', {
        location: { origin: 'https://bb.fixture' }, requests,
        DOMParser: FixtureDOMParser,
        fetchWithRetry: async url => {
            requests.push(url);
            if (!fixtures) return entries;
            assert.ok(fixtures.has(url), 'unexpected request ' + url);
            return fixtures.get(url);
        },
        getIgnored: () => ignored,
        refreshStatuses,
    });
    for (const name of ['toItems', 'isListPath', 'contentList', 'isEmptyListPage', 'folderKey', 'readItems', 'loadItems', 'scanHomework']) {
        vm.runInContext(extractFunction(name), context);
    }
    return context;
}

const folder = (id, type = 'listContent', course = 'a') => ({
    name: id, link: `https://bb.fixture/webapps/blackboard/content/${type}.jsp?course_id=${course}&content_id=${id}`,
});

test('nested folders deduplicate aliases, shared assignments and cycles, excluding unrelated links', async () => {
    const root = folder('root'), left = folder('left'), right = folder('right');
    const wrapper = folder('lab', 'contentWrapper'), lab = folder('lab');
    const one = entry('a', 'a1', '第一项'), two = entry('a', 'a2', '第二项');
    const pages = new Map([
        [root.link, [left, right, one, folder('left', 'listContentEditable'),
            folder('other', 'listContent', 'b'), entry('b', 'b1', '跨课'),
            { link: left.link.replace('bb.fixture', 'other.fixture') }, { link: '#resource' }]],
        [left.link, [wrapper, one]], [right.link, [wrapper, root]],
        [wrapper.link, { frames: [lab] }], [lab.link, [two, left]],
    ]);
    const context = countContext(async (items, callback) => {
        assert.deepEqual([...items].map(item => item.contentId), ['a2']);
        callback(items[0], [2, null]);
    }, pages, ['a1']);
    const result = await context.countUnsubmitted('a', root.link, () => {});
    assert.equal(result.total, 2);
    assert.equal(result.ignored, 1);
    assert.equal(result.u, 1);
    assert.equal(result.failed, 0);
    assert.deepEqual(context.requests.sort(), [...pages.keys()].sort());
    const rows = await context.loadItems(root.link, 'a');
    await context.scanHomework('a', root.link, rows);
    for (const row of rows.filter(row => row.folder)) {
        assert.deepEqual([...row.members].map(item => item.contentId).sort(), ['a1', 'a2']);
    }
});

test('failed and unrecognized folders remain incomplete while empty folders are valid', async () => {
    const root = folder('root'), empty = folder('empty'), missing = folder('missing'), broken = folder('broken');
    const pages = new Map([
        [root.link, [empty, missing, broken, entry('a', 'a1', '第一项')]],
        [empty.link, []], [missing.link, null], [broken.link, { frames: [] }],
    ]);
    const context = countContext(async (items, callback) => callback(items[0], [2, null]), pages);
    const result = await context.countUnsubmitted('a', root.link, () => {});
    assert.equal(result.u, 1);
    assert.equal(result.failed, 2);
    pages.set(root.link, [missing]);
    const incomplete = await context.countUnsubmitted('a', root.link, () => {});
    assert.equal(incomplete.total, 0);
    assert.equal(incomplete.failed, 1);
});

function emptyPageDoc({ title = '编程作业', hasContainer = true, noItems = false, containerText = '',
    hiddenText = '', hasInteractive = false, hasError = false, hasChrome = true, contentNoItems = false } = {}) {
    const container = hasContainer ? {
        matches: selector => noItems && selector.includes('.noItems'),
        querySelector: selector => {
            if (selector.includes('.noItems')) return noItems ? {} : null;
            if (selector.includes('a[href]')) return hasInteractive ? {} : null;
            return null;
        },
        cloneNode() {
            let text = containerText + hiddenText;
            return {
                get textContent() { return text; },
                querySelector: selector => (selector.includes('a[href]') && hasInteractive ? {} : null),
                querySelectorAll: selector => (selector.includes('.hideoff') ? [{ remove() { text = containerText; } }] : []),
            };
        },
    } : null;
    return {
        doc: {
            querySelector: selector => {
                if (selector.includes('.receipt.bad')) return hasError ? {} : null;
                if (selector === '#pageTitleText') return title === null ? null : { textContent: title };
                if (selector === '#containerdiv') return container;
                if (selector.includes('#content .noItems')) return contentNoItems ? {} : null;
                if (selector.includes('#courseMenuPalette')) return hasChrome ? {} : null;
                return null;
            },
            querySelectorAll: () => [],
        },
    };
}

test('empty Blackboard folders without contentList succeed while error or unknown pages fail', async () => {
    const root = folder('root');
    const noItemsFolder = folder('no-items');
    const blankFolder = folder('blank');
    const textFolder = folder('text');
    const errorTitleFolder = folder('err-title');
    const errorReceiptFolder = folder('err-receipt');
    const unknownTextFolder = folder('unknown-text');
    const interactiveFolder = folder('interactive');
    const namedErrorFolder = folder('error-handling');
    const pages = new Map([
        [root.link, [noItemsFolder, blankFolder, textFolder, namedErrorFolder, entry('a', 'a1', '第一项')]],
        [noItemsFolder.link, emptyPageDoc({ noItems: true })],
        [blankFolder.link, emptyPageDoc({ containerText: '   ', hiddenText: '内容' })],
        [textFolder.link, emptyPageDoc({ containerText: '看起来此处没有任何内容。请联系您的教师以添加内容。' })],
        [namedErrorFolder.link, emptyPageDoc({ title: 'Error Handling', noItems: true })],
        [errorTitleFolder.link, emptyPageDoc({ title: '错误', noItems: true })],
        [errorReceiptFolder.link, emptyPageDoc({ hasError: true, noItems: true })],
        [unknownTextFolder.link, emptyPageDoc({ containerText: '发生未知异常，请稍后重试' })],
        [interactiveFolder.link, emptyPageDoc({ containerText: '', hasInteractive: true })],
    ]);
    const context = countContext(async (items, callback) => callback(items[0], [1, null]), pages);
    const result = await context.countUnsubmitted('a', root.link, () => {});
    assert.equal(result.total, 1);
    assert.equal(result.u, 0);
    assert.equal(result.failed, 0);
    for (const bad of [errorTitleFolder, errorReceiptFolder, unknownTextFolder, interactiveFolder]) {
        assert.equal(await context.loadItems(bad.link, 'a'), null, bad.name + ' must remain failed');
    }
});

test('partial results retain known count and failure instead of complete zero', async () => {
    const progress = [];
    const context = countContext(async (entries, onResult) => {
        onResult(entries[0], [2, null]);
        onResult(entries[1], [3, null]);
    });
    const result = await context.countUnsubmitted('a', 'https://bb.fixture/area', value => progress.push(value));
    assert.equal(result.u, 1);
    assert.equal(result.failed, 1);
    assert.equal(result.pending, 0);
    assert.ok(progress.some(value => value.u === 1 && value.pending === 1));
});

test('silently skipped callbacks cannot leave a successful zero result', async () => {
    // This was the production failure: Promise.all([]) fulfilled without processing any item.
    const context = countContext(async () => {});
    const result = await context.countUnsubmitted('a', 'https://bb.fixture/area', () => {});
    assert.ok(result.failed >= 2, 'unresolved items must be marked as failed, never cached as a complete zero');
});

function cacheContext(initial = null) {
    let stored = initial === null ? null : JSON.stringify(initial);
    const context = vm.createContext({
        localStorage: {
            getItem: () => stored,
            setItem: (_key, value) => { stored = value; },
        },
    });
    const schema = source.match(/^    const CACHE_SCHEMA = .+;$/m)?.[0];
    assert.ok(schema, 'cache schema must be versioned');
    vm.runInContext(`${prototypeArrayFrom}\n${schema}\n${[
        'readCourseCache', 'saveCourseCache', 'clearedCourses', 'toItems', 'syncPortalCount',
    ].map(name => extractFunction(name)).join('\n')}`, context);
    return { context, readStored: () => JSON.parse(stored) };
}

test('legacy zero statistics migrate as URL only and cannot suppress a fresh count', () => {
    const { context } = cacheContext({
        date: '2026-10-25',
        data: { a: { u: 0, hw: true, url: 'https://bb.fixture/area', states: { a1: { s: 1 } } } },
    });
    const entry = context.readCourseCache().a;
    assert.equal(entry.url, 'https://bb.fixture/area');
    assert.equal(entry.u, undefined);
    assert.equal(entry.states, undefined);
});

test('schema 3 caches lack names and due dates, so only the homework link is kept', () => {
    const { context } = cacheContext({ schema: 3, data: {
        a: { u: 2, hw: true, url: 'https://bb.fixture/area', t: 1, states: { a1: { s: 2, e: null } } },
        b: { u: 0, hw: false, url: null, t: 1 },
    } });
    assert.deepEqual(JSON.parse(JSON.stringify(context.readCourseCache())), { a: { url: 'https://bb.fixture/area' } });
});

test('only a cleared count in the current cache format triggers a recheck in other tabs', () => {
    const { context } = cacheContext();
    const cache = (data, schema = 4) => JSON.stringify({ schema, data });
    const full = { a: { url: 'x', u: 1, t: 1 }, b: { url: 'y', u: 0, t: 1 } };
    const cleared = { a: { url: 'x' }, b: full.b };
    const ids = (...values) => [...context.clearedCourses(...values)];
    assert.deepEqual(ids(cache(full), cache(cleared)), ['a']);
    assert.deepEqual(ids(cache(full), cache({ ...full, a: { url: 'x', u: 2, t: 2 } })), [], 'a new count is not a cleared one');
    // 新旧两个版本的主页同时可见时，互相改写格式不能引发无休止的查询。
    assert.deepEqual(ids(cache(full), cache({ a: { url: 'x' }, b: { url: 'y' } }, 3)), []);
    assert.deepEqual(ids(cache(full, 3), cache({ a: { url: 'x' }, b: { url: 'y' } })), []);
    assert.deepEqual(ids(null, cache(full)), []);
    assert.deepEqual(ids(cache(full), null), []);
    assert.deepEqual(ids(cache(full), 'broken'), []);
});

test('cache rejects a zero with unresolved items or failures but retains reusable items', () => {
    const { context, readStored } = cacheContext();
    const items = [{ id: 'a1', name: '第一项', link: 'x', due: 0, s: 2, e: null }];
    context.saveCourseCache('a', { u: 0, pending: 1, failed: 0, items });
    assert.equal(readStored().data.a.u, null);
    context.saveCourseCache('a', { u: 0, pending: 0, failed: 1, items });
    assert.equal(readStored().data.a.u, null);
    assert.deepEqual(readStored().data.a.items, items);
    context.saveCourseCache('a', { u: 1, pending: 0, failed: 0, items });
    assert.equal(readStored().data.a.u, 1);
});

test('homework synchronization shares pending and completed item snapshots', () => {
    const { context, readStored } = cacheContext();
    context.syncPortalCount('a', 1, 'https://bb.fixture/area', [
        { contentId: 'a1', name: '一', link: 'l1', status: 2, extra: null, due: 5e12 },
        { contentId: 'a2', name: '二', link: 'l2', status: 5, extra: '96 /100', due: 0 },
        { contentId: 'a3', name: '三', link: 'l3', status: 4, ignored: true },
    ]);
    const cached = readStored().data.a;
    assert.equal(cached.u, 1);
    assert.equal(cached.total, 3);
    assert.equal(cached.ignored, 1);
    assert.deepEqual(cached.items, [
        { id: 'a1', name: '一', link: 'l1', due: 5e12, s: 2, e: null },
        { id: 'a2', name: '二', link: 'l2', due: 0, s: 5, e: '96 /100' },
        { id: 'a3', name: '三', link: 'l3', due: null, s: 4, e: null },
    ]);
});

test('older refresh completion cannot unlock a restored item or count a later ignore', async () => {
    const a = { ...entry('a', 'a1', '第一项'), status: 0, refreshing: true, ignored: false };
    const b = { ...entry('a', 'a2', '第二项'), status: 0, refreshing: true, ignored: false };
    const entries = [a, b];
    const requests = [];
    const ignoreWrites = [];
    const syncedCounts = [];
    const context = vm.createContext({
        entries, entry: a, location: { href: 'https://bb.fixture/area' },
        isRoot: true, courseId: 'a', folderFailures: 0, scanning: false,
        render() {}, invalidatePortal() {},
        ignoreHw: (...args) => ignoreWrites.push(args),
        syncPortalCount: (_courseId, count) => syncedCounts.push(count),
        refreshStatuses(items, onResult) {
            let resolve;
            const promise = new Promise(done => { resolve = done; });
            requests.push({ items, onResult, promise, resolve });
            return promise;
        },
    });
    vm.runInContext(`${prototypeArrayFrom}\n${extractFunction('syncPortal', 8)}\n${extractFunction('refresh', 8)}`, context);
    // Exercise the real ignore/restore handler, including its pending-query guard.
    const marker = "toggle.addEventListener('click', ";
    const start = source.indexOf(marker) + marker.length;
    const end = source.indexOf('\n            });', start);
    assert.ok(start >= marker.length && end > start);
    vm.runInContext(`var clickHandler = ${source.slice(start, end)}\n};`, context);
    const click = () => context.clickHandler({ preventDefault() {}, stopPropagation() {} });

    const firstRefresh = context.refresh(entries);
    requests[0].onResult(a, [2, null]);
    click(); // Ignore the already resolved A while B is still being queried.
    click(); // Restore A and start a second, independent query for it.
    assert.equal(requests.length, 2);
    assert.equal(a.refreshing, true);

    requests[0].onResult(b, [2, null]);
    requests[0].resolve();
    await firstRefresh;
    assert.equal(a.refreshing, true, 'old batch cleanup must leave the newer restore query running');
    assert.equal(a.status, 0, 'a valid newer query must not be changed into a failure');
    click(); // Must remain disabled until the restore query returns.
    assert.equal(ignoreWrites.length, 2, 'pending restore must not accept another ignore action');
    assert.equal(a.ignored, false);
    assert.deepEqual(syncedCounts, [], 'no complete count may be synchronized while the restore is pending');

    requests[1].onResult(a, [2, null]);
    requests[1].resolve();
    await requests[1].promise;
    assert.equal(a.refreshing, false);
    assert.equal(a.status, 2);
    click(); // Once enabled, ignoring A must persist and remove it from the count.
    assert.equal(a.ignored, true);
    assert.equal(a.status, 4);
    assert.equal(syncedCounts.at(-1), 1);
    const before = syncedCounts.length;
    context.scanning = true;
    context.syncPortal();
    assert.equal(syncedCounts.length, before, 'totals must not be synchronized before folders are read');
    context.scanning = false;
    context.isRoot = false;
    context.syncPortal();
    assert.equal(syncedCounts.length, before, 'subfolders must never replace course totals or the root URL');
});

// Fake rows cover the status decisions; selectors against real markup still need the preview.
function gradeRow({ name, category = '作业', rowClass = '', activity = '', grade = '-', points = '', history, needsGrading, icon, due = null }) {
    const text = value => ({ textContent: value });
    const cell = {
        cloneNode: () => ({ textContent: name, querySelectorAll: () => [] }),
        querySelector: () => (history ? {} : null),
    };
    const nodes = {
        '.gradable': cell, '.itemCat': text(category), '.activity .activityType': text(activity),
        '.grade > .grade': text(grade), '.pointsPossible': points ? text(points) : null,
        '.gradeStatus img[src*="needs_grading"]': needsGrading ? {} : null,
        '.gradeStatus img, .gradeStatus .tooltip': needsGrading || icon ? {} : null,
    };
    return {
        classList: { contains: value => rowClass.split(' ').includes(value) },
        getAttribute: name => (name === 'duedate' ? due : null),
        querySelector: selector => {
            assert.ok(selector in nodes, 'unexpected selector ' + selector);
            return nodes[selector];
        },
    };
}

test('grade rows map to statuses and leave drafts, manual grades and duplicates undecided', async () => {
    const upcoming = { rowClass: 'upcoming_item_row', activity: '尚未评分' };
    const rows = [
        gradeRow({ name: '总计', rowClass: 'calculatedRow' }),
        gradeRow({ name: '期中测验', category: '测试', ...upcoming }),
        gradeRow({ name: ' 待  交 ', due: '1767196740000', ...upcoming }),
        gradeRow({ name: 'English', category: 'Assignment', rowClass: 'upcoming_item_row', activity: 'Not graded' }),
        gradeRow({ name: '已交', rowClass: 'upcoming_item_row', activity: '已提交', needsGrading: true, due: '0' }),
        gradeRow({ name: '已评分', rowClass: 'graded_item_row', activity: '已评分', grade: '96.00000', points: '/100', history: true }),
        gradeRow({ name: '草稿', rowClass: 'upcoming_item_row', activity: '进行中', icon: true, due: '1767196740000' }),
        gradeRow({ name: '人工零分', rowClass: 'graded_item_row', activity: '已评分', grade: '0.00000' }),
        gradeRow({ name: '重名', ...upcoming }), gradeRow({ name: '重名', ...upcoming }),
    ];
    const context = contextFor('queryGradeStatuses', {
        fetchWithRetry: async () => 'page',
        DOMParser: class { parseFromString() { return { querySelectorAll: () => rows }; } },
    });
    const statuses = await context.queryGradeStatuses('a');
    assert.deepEqual(JSON.parse(JSON.stringify([...statuses])), [
        ['待 交', [2, null, 1767196740000]], ['English', [2, null, null]], ['已交', [1, null, 0]], ['已评分', [5, '96 /100', null]],
        ['草稿', [0, null, 1767196740000]], ['人工零分', [0, null, null]], ['重名', null],
    ]);
});

test('single assignment pages are recognized in Chinese and English', async () => {
    let title;
    const context = contextFor('queryStatus', {
        readDue: () => 7,
        fetchWithRetry: async () => 'page',
        DOMParser: class {
            parseFromString() { return { getElementById: id => (id === 'pageTitleText' ? { textContent: title } : null) }; }
        },
    });
    for (const [text, status] of [['上载作业: 一', 2], ['Upload Assignment: 1', 2], ['复查提交历史记录: 一', 1],
        ['Review Submission History: 1', 1], ['其他页面', 3]]) {
        title = text;
        const result = await context.queryStatus('x');
        assert.equal(result[0], status, text);
        assert.equal(result[2], status === 3 ? null : 7, text);
    }
});

// 标签后面紧跟内容，两种页面的结构只差外层容器。
function duePage(boxId, label, value) {
    const node = { textContent: label, nextElementSibling: value === undefined ? null : { textContent: value } };
    return { getElementById: id => (id === boxId ? { querySelectorAll: () => (label ? [node] : []) } : null) };
}

test('single assignment pages give a time, an explicit absence or unknown', () => {
    const context = contextFor('dayStart');
    vm.runInContext(timeSource.replace(extractFunction('dayStart'), ''), context);
    const expected = Date.UTC(2027, 0, 10, 15, 59);
    assert.equal(context.readDue(duePage('metadata', '截止日期', ' 2027年1月10日 星期日\n 下午11:59 ')), expected);
    assert.equal(context.readDue(duePage('assignmentInfo', '截止日期', '2027年1月10日 23:59')), expected);
    assert.equal(context.parseDue('2027年1月10日 上午12:05'), Date.UTC(2027, 0, 9, 16, 5));
    assert.equal(context.parseDue('2027年1月10日 下午12:05'), Date.UTC(2027, 0, 10, 4, 5));
    assert.equal(context.readDue(duePage('metadata', '')), 0, 'a page without the label has no due date');
    assert.equal(context.readDue(duePage('metadata', '截止日期', 'Sunday, January 10')), null, 'unknown formats are not guessed');
    assert.equal(context.readDue(duePage('other', '截止日期', '2027年1月10日 23:59')), null);
});

test('batch due dates survive undecided statuses, and unknown differs from not set', async () => {
    const entries = [entry('a', 'a1', '草稿'), entry('a', 'a2', '不在表中'), entry('a', 'a3', '未设'), entry('a', 'a4', '读不到')];
    const ignored = entry('a', 'a5', '已忽略');
    const single = { a1: [2, null, 5], a2: [2, null, 6], a4: [3, null, null] };
    const context = contextFor('refreshStatuses', {
        queryGradeStatuses: async () => new Map([['草稿', [0, null, 9]], ['未设', [2, null, 0]], ['已忽略', [2, null, 8]]]),
        queryStatus: async link => single[new URL(link).searchParams.get('content_id')],
        markSubmitted: () => {},
    });
    const results = {};
    await context.refreshStatuses(entries, (item, result) => { results[item.contentId] = [...result]; }, [...entries, ignored]);
    assert.deepEqual(results, { a1: [2, null, 9], a2: [2, null, 6], a3: [2, null, 0], a4: [3, null, null] });
    assert.equal(ignored.due, 8, 'ignored items are not queried but still get their due date');
});

const at = text => Date.parse(text + '+08:00');

function timeContext(...names) {
    const context = vm.createContext({});
    vm.runInContext(prototypeArrayFrom + timeSource + names.map(name => '\n' + extractFunction(name)).join(''), context);
    return context;
}

test('tasks are grouped by Beijing calendar days across a year boundary', () => {
    const context = timeContext();
    const now = at('2026-12-22T14:32');
    const names = { justOver: now, soon: now + 1, today: at('2026-12-22T23:59'), nextYear: at('2027-01-01T00:00'),
        last: at('2027-01-04T23:59'), after: at('2027-01-05T00:00'), old: at('2026-12-01T00:00'), none: 0, unknown: null };
    const groups = context.groupTasks(Object.entries(names).map(([name, due]) => ({ name, due })), now);
    const list = key => [...groups[key]].map(task => task.name);
    assert.deepEqual(list('upcoming'), ['soon', 'today', 'nextYear', 'last']);
    assert.deepEqual(list('later'), ['after']);
    assert.deepEqual(list('overdue'), ['justOver', 'old']);
    assert.deepEqual(list('undated'), ['none', 'unknown']);
    assert.equal(context.dayStart(at('2027-01-01T00:00')), at('2027-01-01T00:00'));
    assert.equal(context.dateParts(at('2027-01-01T00:00')).weekday, 5);
    assert.equal(context.monthDay(at('2027-01-04T23:59'), now), '1 月 4 日');
    assert.equal(context.monthDay(at('2025-12-01T00:00'), now), '2025 年 12 月 1 日');
});

test('remaining time never rounds up and never shows zero minutes', () => {
    const context = timeContext();
    const left = ms => [...context.remaining(ms, 0)].join(' ');
    assert.equal(left(1), '1 分钟');
    assert.equal(left(59.9 * 6e4), '59 分钟');
    assert.equal(left(36e5), '1 小时');
    assert.equal(left(24 * 36e5 - 1), '23 小时');
    assert.equal(left(24 * 36e5), '1 天');
    assert.equal(left(47 * 36e5), '1 天');
});

test('dates do not depend on the time zone of the computer', () => {
    const saved = process.env.TZ;
    const read = () => {
        const context = timeContext();
        const { month, day, time } = context.dateParts(at('2026-12-31T23:59'));
        return [new Date(0).getTimezoneOffset(), month, day, time, context.parseDue('2026年12月31日 下午11:59')];
    };
    try {
        for (const [zone, offset] of [['America/Los_Angeles', 480], ['Asia/Shanghai', -480]]) {
            process.env.TZ = zone;
            assert.deepEqual(read(), [offset, 12, 31, '23:59', at('2026-12-31T23:59')], zone);
        }
    } finally {
        if (saved === undefined) delete process.env.TZ;
        else process.env.TZ = saved;
    }
});

test('portal heading only claims completion when every course was read', () => {
    const { portalHeading } = timeContext('portalHeading');
    const heading = (groups, state) => portalHeading({ upcoming: [], undated: [], later: [], overdue: [], ...groups },
        { loading: false, failed: false, total: 5, ...state });
    assert.equal(heading({ upcoming: [1, 2] }, { loading: true, failed: true }), '两周内有 2 项作业待提交');
    assert.equal(heading({}, { loading: true }), '正在加载作业');
    assert.equal(heading({ overdue: [1] }), '两周内无待提交作业');
    assert.equal(heading({ later: [1] }, { failed: true }), '两周内无待提交作业');
    assert.equal(heading({ undated: [1] }), '两周内无待提交作业');
    assert.equal(heading({}, { failed: true }), '暂未发现待提交作业');
    assert.equal(heading({}, { failed: true, allFailed: true, total: 0 }), '作业加载失败');
    assert.equal(heading({ overdue: [1] }, { failed: true }), '暂未发现待提交作业');
    assert.equal(heading({}), '作业已全部提交');
    assert.equal(heading({}, { total: 0 }), '暂无作业');
});

test('homework heading reports pending work before failures and completion last', () => {
    const { homeworkHeading } = timeContext('homeworkHeading');
    const heading = state => homeworkHeading({ unsubmitted: 0, busy: false, failed: 0, folderFailures: 0, total: 3, ignored: 0, ...state });
    assert.equal(heading({ unsubmitted: 2, busy: true, failed: 1 }), '2 项作业未提交');
    assert.equal(heading({ busy: true }), '正在加载作业');
    assert.equal(heading({ failed: 1 }), '1 项作业加载失败');
    assert.equal(heading({ folderFailures: 1 }), '部分加载失败');
    assert.equal(heading({ ignored: 1 }), '暂无未提交的作业');
    assert.equal(heading({ ignored: 3 }), '暂无未提交的作业');
    assert.equal(heading({ total: 0 }), '暂无作业');
});

test('dueTone distinguishes four countdown tiers, unset deadlines and unread times', () => {
    const context = timeContext();
    const DAY = 24 * 36e5;
    const tone = due => context.dueTone(due, 10 * DAY);
    assert.equal(tone(10 * DAY + 1), 'due-1');
    assert.equal(tone(11 * DAY - 1), 'due-1');
    assert.equal(tone(11 * DAY), 'due-3');
    assert.equal(tone(13 * DAY - 1), 'due-3');
    assert.equal(tone(13 * DAY), 'due-5');
    assert.equal(tone(15 * DAY - 1), 'due-5');
    assert.equal(tone(15 * DAY), 'due-far');
    assert.equal(tone(30 * DAY), 'due-far');
    assert.equal(tone(0), 'due-unset');
    assert.equal(tone(null), null);
    assert.equal(tone(10 * DAY), null);
    assert.equal(tone(9 * DAY), null);
});

test('homework states follow the due date and keep unknown times apart from unset ones', () => {
    const { describeState } = timeContext('describeState');
    const now = at('2026-12-22T14:32');
    const show = (status, due, extra = null) => {
        const { tone, text, before, value, after, when, retry } = describeState({ status, extra, due }, now);
        return [tone, text || [before, value, after].join(''), when, !!retry];
    };
    assert.deepEqual(show(2, at('2026-12-22T23:59')), ['due-1', '剩余 9 小时', '12 月 22 日 23:59 截止', false]);
    assert.deepEqual(show(2, at('2026-12-24T18:00')), ['due-3', '剩余 2 天', '12 月 24 日 18:00 截止', false]);
    assert.deepEqual(show(2, at('2026-12-26T20:00')), ['due-5', '剩余 4 天', '12 月 26 日 20:00 截止', false]);
    assert.deepEqual(show(2, at('2026-12-27T23:59')), ['due-far', '剩余 5 天', '12 月 27 日 23:59 截止', false]);
    assert.deepEqual(show(2, now), ['open', '逾期未提交', '12 月 22 日 14:32 截止', false]);
    assert.deepEqual(show(2, 0), ['due-unset', '未提交', '未设截止时间', false]);
    assert.deepEqual(show(2, null), ['open', '未提交', '截止时间见作业页面', false]);
    assert.deepEqual(show(1, null), ['done', '已提交，待评分', '', false]);
    assert.deepEqual(show(5, 0, '96 /100'), ['score', '96 / 100', '已评分', false]);
    assert.deepEqual(show(3, null), ['open', '加载失败', '', true]);
    assert.deepEqual(show(4, 0), ['done', '已忽略', '未设截止时间', false]);
});

test('filters keep incomplete folders visible and hide complete non-matching ones', () => {
    const context = contextFor('renderFolder');
    const pendingOnly = { matches: item => item.status === 2 };
    const row = (members, failed = 0) => ({ members, failed, hint: {}, hw: { dataset: {}, hidden: false } });
    const failed = row([], 1), done = row([{ status: 1 }]), unread = row(undefined);
    for (const item of [failed, done, unread]) context.renderFolder(item, pendingOnly, true);
    assert.equal(failed.hw.hidden, false);
    assert.equal(done.hw.hidden, true);
    assert.equal(unread.hw.hidden, false);
    const text = (members, failures) => {
        const item = row(members, failures);
        context.renderFolder(item, { matches: () => true }, false);
        return item.hint.textContent;
    };
    assert.equal(text([{ status: 2 }, { status: 1 }]), '1 项未提交');
    assert.equal(text([{ status: 2 }], 1), '1 项未提交，部分加载失败');
    assert.equal(text([{ status: 0 }]), '正在加载');
    assert.equal(text([{ status: 1 }, { status: 4, ignored: true }]), '无待交');
    assert.equal(text([{ status: 4, ignored: true }]), '已忽略');
    assert.equal(text([]), '暂无作业');
});

test('course summary identifies cached counts and distinguishes all failed from a verified zero', () => {
    const { courseSummary } = contextFor('courseSummary');
    const cached = { ready: true, failed: 1, unsub: 4, stale: true };
    const fresh = { ready: true, failed: 0, unsub: 2 };
    const summary = items => ({ ...courseSummary(items) });
    assert.deepEqual(summary([cached, fresh]), { count: 6, courses: 2, stale: 4 });
    assert.deepEqual(summary([cached]), { count: 4, courses: 1, stale: 4 });
    assert.deepEqual(summary([{ ready: true, failed: 1, unsub: 0 }]), { count: '—', courses: '—', stale: 0 });
    assert.deepEqual(summary([{ ...fresh, unsub: 0 }]), { count: 0, courses: 0, stale: 0 });
});

test('course deadlines select the nearest future task and count overdue work without relying on list order', () => {
    const { courseDeadlines } = contextFor('courseDeadlines');
    const next = { due: 101 };
    const tasks = [{ due: 200 }, { due: null }, { due: 100 }, next, { due: 99 }, { due: 0 }];
    const result = courseDeadlines({ ready: true, tasks }, 100);
    assert.equal(result.next, next);
    assert.equal(result.late, 2);
    assert.deepEqual({ ...courseDeadlines({ ready: true, tasks }, 200) }, { next: null, late: 4 });
});

test('cached or loading courses supply no deadline link or overdue count', () => {
    const { courseDeadlines } = contextFor('courseDeadlines');
    for (const state of [{ ready: false }, { ready: true, stale: true }]) {
        const result = courseDeadlines({ ...state, tasks: [{ due: 99 }, { due: 101 }] }, 100);
        assert.deepEqual({ ...result }, { next: null, late: 0 });
    }
});

test('both course views distinguish ignored work, failed checks and completed work', () => {
    const { courseState } = contextFor('courseState');
    const state = props => courseState({ ready: true, hasHw: true, total: 2, ...props });
    assert.equal(state({ ignored: 1 }).label, '无待交');
    assert.equal(state({ ignored: 2 }).label, '已忽略');
    assert.equal(state({ ignored: 0 }).label, '已全部提交');
    assert.equal(state({ failed: 1, ignored: 1 }).retry, true);
    assert.equal(state({ unsub: 2, stale: true, failed: 1 }).detail, '上次结果');
});

function courseContext(cached, count) {
    const saved = [];
    const shown = [];
    const context = contextFor('queryCourse', {
        readCourseCache: () => (cached ? { a: cached } : {}),
        saveCourseCache: (id, result) => saved.push(result),
        countUnsubmitted: count, refreshChanged() {},
        updateBadge: item => shown.push(item.unsub),
    }, 8);
    context.console = { ...console, warn() {} };
    return { context, saved, shown };
}

test('rechecking keeps the previous count until the course is complete', async () => {
    const items = [{ id: 'a1', s: 2 }, { id: 'a2', s: 1 }, { id: 'a3', s: 2 }, { id: 'a4', s: 2 }];
    const kept = [];
    const item = { courseId: 'a', a: {}, unsub: 0 };
    const { context, saved, shown } = courseContext({ u: 3, hw: true, url: 'area', items }, async (id, url, onProgress) => {
        onProgress({ u: 0, hw: true, url, pending: 1 });
        onProgress({ u: 1, hw: true, url, pending: 1, total: 2, items: items.slice(0, 2) });
        kept.push(...item.tasks);
        return { u: 2, hw: true, url, pending: 0, failed: 0, total: 2, items: items.slice(1) };
    });
    await context.queryCourse(item);
    assert.deepEqual(shown, [3, 3, 3, 2]);
    assert.deepEqual(kept.map(task => task.id), ['a1', 'a3', 'a4'], 'the agenda must not shrink while rechecking');
    assert.deepEqual([...item.tasks].map(task => task.id), ['a3', 'a4']);
    assert.equal(item.stale, false);
    assert.equal(saved.length, 1);
});

test('failure before reading the list keeps the count and cached homework link', async () => {
    const items = [{ id: 'a1', s: 2 }, { id: 'a2', s: 2 }, { id: 'a3', s: 2 }];
    const cached = { u: 3, hw: true, url: 'area', items };
    const { context, saved } = courseContext(cached, async () => ({ u: 0, hw: true, url: null, failed: 1, expired: true }));
    const item = { courseId: 'a', a: {}, unsub: 0 };
    await context.queryCourse(item);
    assert.equal(item.unsub, 3);
    assert.equal(item.tasks.length, 3, 'the last known tasks stay in the agenda');
    assert.ok(item.stale && item.expired && item.failed);
    assert.equal(item.a.href, 'area');
    assert.deepEqual(saved, [], 'an unread course must not overwrite its cache');
});

test('assignment attempts are read by exact contentId and mapped cleanly', async () => {
    const responses = new Map([
        ['a/c0', JSON.stringify({ results: [{ contentId: 'c0', grading: { attemptsAllowed: 0, scoringModel: 'Last' } }] })],
        ['a/c1', JSON.stringify({ results: [{ contentId: 'c1', grading: { attemptsAllowed: 1, scoringModel: 'Highest' } }] })],
        ['a/c2', JSON.stringify({ results: [{ contentId: 'c2', grading: { attemptsAllowed: 2, scoringModel: 'Highest' } }] })],
        ['a/c3', JSON.stringify({ results: [{ contentId: 'c3', grading: { attemptsAllowed: 3, scoringModel: 'First' } }] })],
        ['a/other', JSON.stringify({ results: [{ contentId: 'c999', grading: { attemptsAllowed: 3, scoringModel: 'Average' } }] })],
        ['a/bad', 'not-json'],
        ['a/fail', null],
    ]);
    const scoringModels = source.match(/^    const SCORING_MODELS = \{[\s\S]*?\n    \};$/m)?.[0];
    assert.ok(scoringModels, 'SCORING_MODELS must exist');
    const context = vm.createContext({
        URL,
        encodeURIComponent,
        fetchWithRetry: async url => {
            const match = /courses\/([^/]+)\/gradebook\/columns\?contentId=([^&]+)/.exec(url);
            assert.ok(match, 'unexpected URL ' + url);
            return responses.get(`${match[1]}/${match[2]}`) ?? null;
        },
    });
    vm.runInContext(`${prototypeArrayFrom}\n${scoringModels}\n${extractFunction('describeAttempts')}\n${extractFunction('queryAssignmentAttempts')}`, context);
    assert.deepEqual(JSON.parse(JSON.stringify(await context.queryAssignmentAttempts('a', 'c0'))), { label: '不限次', sub: '' });
    assert.deepEqual(JSON.parse(JSON.stringify(await context.queryAssignmentAttempts('a', 'c1'))), { label: '仅 1 次', sub: '' });
    assert.deepEqual(JSON.parse(JSON.stringify(await context.queryAssignmentAttempts('a', 'c2'))), { label: '最多 2 次', sub: '按最高分计分' });
    assert.deepEqual(JSON.parse(JSON.stringify(await context.queryAssignmentAttempts('a', 'c3'))), { label: '最多 3 次', sub: '按第一次评分计分' });
    assert.equal(await context.queryAssignmentAttempts('a', 'other'), null, 'must never match a different contentId');
    assert.equal(await context.queryAssignmentAttempts('a', 'bad'), null);
    assert.equal(await context.queryAssignmentAttempts('a', 'fail'), null);
    assert.equal(await context.queryAssignmentAttempts('', 'c0'), null);
    assert.equal(context.describeAttempts({ attemptsAllowed: -1 }), null);
    assert.equal(context.describeAttempts({ attemptsAllowed: null }), null);
});

test('助手布局只引用统一的尺寸、排版和间距变量', () => {
    const css = source.match(/css\.textContent = `([\s\S]+?)`;/)?.[1];
    assert.ok(css, '找不到助手样式');
    const tokens = css.match(/:root\s*\{([^}]+)\}/)?.[1];
    assert.ok(tokens, '找不到基础变量');
    const rules = css.replace(tokens, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(rules, /[\d.]+(?:px|r?em|ch|pt|v[hw]|cq[whi])\b/i);
    assert.doesNotMatch(rules, /(?:gap|margin|padding|radius|font-size|width|height)[\w-]*:\s*[^;{}]*?(?<!\d)(?!100%)\d+%/);
    assert.doesNotMatch(source, /\.style\.\w+\s*=\s*[^;\n]*\d+(?:px|r?em|pt)\b/);
    const defined = new Set([...css.matchAll(/(--ub-[\w-]+)\s*:/g)].map(m => m[1]));
    for (const [, name] of css.matchAll(/var\((--ub-[\w-]+)/g)) assert.ok(defined.has(name), name);
    for (const [, step, value] of tokens.matchAll(/--ub-space-(\d+):\s*(\d+px)/g)) {
        assert.ok([2, 4, 6, 8, 12, 16, 20, 24, 40].includes(+step), step);
        assert.equal(value, step + 'px');
    }
});
