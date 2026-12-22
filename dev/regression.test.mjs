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
    for (const name of ['isListPath', 'contentList', 'folderKey', 'readItems', 'loadItems', 'scanHomework']) {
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
        'readCourseCache', 'saveCourseCache', 'syncPortalCount',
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

test('cache rejects a zero with unresolved items or failures but retains reusable states', () => {
    const { context, readStored } = cacheContext();
    const states = { a1: { s: 2, e: null } };
    context.saveCourseCache('a', { u: 0, pending: 1, failed: 0, states });
    assert.equal(readStored().data.a.u, null);
    context.saveCourseCache('a', { u: 0, pending: 0, failed: 1, states });
    assert.equal(readStored().data.a.u, null);
    assert.deepEqual(readStored().data.a.states, states);
    context.saveCourseCache('a', { u: 1, pending: 0, failed: 0, states });
    assert.equal(readStored().data.a.u, 1);
});

test('homework synchronization shares pending and completed item snapshots', () => {
    const { context, readStored } = cacheContext();
    context.syncPortalCount('a', 1, 'https://bb.fixture/area', [
        { contentId: 'a1', status: 2, extra: null },
        { contentId: 'a2', status: 5, extra: '96 /100' },
        { contentId: 'a3', status: 4, ignored: true },
    ]);
    const cached = readStored().data.a;
    assert.equal(cached.u, 1);
    assert.equal(cached.total, 3);
    assert.equal(cached.ignored, 1);
    assert.deepEqual(cached.states, { a1: { s: 2, e: null }, a2: { s: 5, e: '96 /100' } });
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
function gradeRow({ name, category = '作业', rowClass = '', activity = '', grade = '-', points = '', history, needsGrading, icon }) {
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
        gradeRow({ name: ' 待  交 ', ...upcoming }),
        gradeRow({ name: 'English', category: 'Assignment', rowClass: 'upcoming_item_row', activity: 'Not graded' }),
        gradeRow({ name: '已交', rowClass: 'upcoming_item_row', activity: '已提交', needsGrading: true }),
        gradeRow({ name: '已评分', rowClass: 'graded_item_row', activity: '已评分', grade: '96.00000', points: '/100', history: true }),
        gradeRow({ name: '草稿', rowClass: 'upcoming_item_row', activity: '进行中', icon: true }),
        gradeRow({ name: '人工零分', rowClass: 'graded_item_row', activity: '已评分', grade: '0.00000' }),
        gradeRow({ name: '重名', ...upcoming }), gradeRow({ name: '重名', ...upcoming }),
    ];
    const context = contextFor('queryGradeStatuses', {
        fetchWithRetry: async () => 'page',
        DOMParser: class { parseFromString() { return { querySelectorAll: () => rows }; } },
    });
    const statuses = await context.queryGradeStatuses('a');
    assert.deepEqual(JSON.parse(JSON.stringify([...statuses])), [
        ['待 交', [2, null]], ['English', [2, null]], ['已交', [1, null]], ['已评分', [5, '96 /100']],
        ['草稿', null], ['人工零分', null], ['重名', null],
    ]);
});

test('single assignment pages are recognized in Chinese and English', async () => {
    let title;
    const context = contextFor('queryStatus', {
        fetchWithRetry: async () => 'page',
        DOMParser: class {
            parseFromString() { return { getElementById: id => (id === 'pageTitleText' ? { textContent: title } : null) }; }
        },
    });
    for (const [text, status] of [['上载作业: 一', 2], ['Upload Assignment: 1', 2], ['复查提交历史记录: 一', 1],
        ['Review Submission History: 1', 1], ['其他页面', 3]]) {
        title = text;
        assert.equal((await context.queryStatus('x'))[0], status, text);
    }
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
    const { context, saved, shown } = courseContext({ u: 3, hw: true, url: 'area' }, async (id, url, onProgress) => {
        onProgress({ u: 0, hw: true, url, pending: 1 });
        onProgress({ u: 1, hw: true, url, pending: 1, total: 2 });
        return { u: 2, hw: true, url, pending: 0, failed: 0, total: 2 };
    });
    const item = { courseId: 'a', a: {}, unsub: 0 };
    await context.queryCourse(item);
    assert.deepEqual(shown, [3, 3, 3, 2]);
    assert.equal(item.stale, false);
    assert.equal(saved.length, 1);
});

test('failure before reading the list keeps the count and cached homework link', async () => {
    const cached = { u: 3, hw: true, url: 'area' };
    const { context, saved } = courseContext(cached, async () => ({ u: 0, hw: true, url: null, failed: 1, expired: true }));
    const item = { courseId: 'a', a: {}, unsub: 0 };
    await context.queryCourse(item);
    assert.equal(item.unsub, 3);
    assert.ok(item.stale && item.expired && item.failed);
    assert.equal(item.a.href, 'area');
    assert.deepEqual(saved, [], 'an unread course must not overwrite its cache');
});
