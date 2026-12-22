// ==UserScript==
// @name         USTC BB Helper
// @name:zh-CN   USTC BB 助手
// @license      gpl-3.0
// @namespace    ustc-bb-helper
// @version      1.5.1
// @description  Enhancements for USTC Blackboard: course and homework overviews, filterable homework status badges with keyboard-accessible ignore controls, courses sorted by unsubmitted homework with direct links, personalized color theme on all pages, auto login and off-campus authentication. Based on PRO's USTC Helper (GPL-3.0), no external dependencies.
// @description:zh-CN  为中科大 bb 网络教学平台增强：课程与作业概览、提交状态筛选、支持键盘操作的忽略按钮；主页按未提交作业数排序，点击课程直达作业区；主页个性化主题颜色全站生效；自动登录及校外认证。基于 PRO 的 USTC Helper (GPL-3.0) bb 模块修复而来，无任何外部依赖。
// @match        https://www.bb.ustc.edu.cn/*
// @match        https://bb.ustc.edu.cn/*
// @icon         https://www.bb.ustc.edu.cn/images/ci/icons/favicon.ico
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';
    const log = console.log.bind(console, "[USTC BB Helper]");
    const path = window.location.pathname;

    // ---------- 校外访问 / 登录页 ----------
    if (path === '/nginx_auth/') {
        // 校外访问时自动点击认证链接
        document.querySelector('a')?.click();
        return;
    }
    if (path === '/' || path === '/webapps/login/') {
        // 登录页自动点击「统一身份认证登录」
        document.querySelector('#login > table > tbody > tr > td:nth-child(2) > span > a')?.click();
        return;
    }

    const isContentList = isListPath(path);
    const isPortal = path === '/webapps/portal/execute/tabs/tabAction';
    const isAssignment = path.startsWith('/webapps/assignment/');

    // ---------- 主题跟随：主页个性化配色应用到所有页面 ----------
    // BB 只给主页加载 /colorpalettes/<主题>/generated/colorpalette.generated.modern.css
    const themeLink = document.querySelector('link[href*="/colorpalettes/"]');
    if (isPortal) {
        // 记录当前主题；主页换主题（或换回无主题的默认样式）后打开一次主页即更新
        try {
            if (themeLink) localStorage.setItem('ustc-bb-theme', themeLink.href);
            else localStorage.removeItem('ustc-bb-theme');
        } catch (e) { /* ignore */ }
    } else if (!themeLink) {
        let themeHref = null;
        try { themeHref = localStorage.getItem('ustc-bb-theme'); } catch (e) { /* ignore */ }
        if (themeHref) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = themeHref;
            document.head.appendChild(link); // 追加在最后，覆盖默认配色
        }
    }

    if (!isContentList && !isPortal && !isAssignment) return;

    // ---------- 共用 ----------
    const css = document.createElement('style');
    css.textContent = `
        .ustc-bb-overview, .ustc-bb-hint, .ustc-bb-filters, .ustc-bb-ignore {
            font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
            box-sizing: border-box;
        }
        .ustc-bb-overview {
            margin: 12px 0 16px;
            padding: 14px 16px;
            border: 1px solid #dbe3ed;
            border-radius: 10px;
            background: #f8fafc;
            color: #172b4d;
        }
        .ustc-bb-overview h3 { margin: 0 0 10px; padding: 0; font-size: 15px; font-weight: 700; }
        .ustc-bb-overview p { margin: 10px 0 0; color: #52627a; font-size: 12px; line-height: 1.6; }
        /* BB 的 contentList 默认带负上外边距；插入概览后仅取消这一方向的负间距。 */
        .ustc-bb-overview + #content_listContainer { margin-top: 0; }
        .ustc-bb-stats { display: flex; flex-wrap: wrap; gap: 8px 16px; margin: 0; padding: 0; }
        .ustc-bb-stat { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; }
        .ustc-bb-stat dt { font-size: 12px; color: #52627a; }
        .ustc-bb-stat dd { margin: 0; color: #172b4d; font-size: 21px; font-weight: 700; line-height: 1.4; font-variant-numeric: tabular-nums; }
        .ustc-bb-stat dd.ustc-bb-stat-alert { color: #b42318; }
        .ustc-bb-filters { display: flex; flex-wrap: wrap; gap: 8px; margin: 0; }
        .ustc-bb-filters button {
            appearance: none; display: inline-flex; align-items: center; gap: 8px;
            min-height: 38px; padding: 6px 12px; margin: 0;
            border: 1px solid #cbd5e1; border-radius: 8px; background: #fff;
            color: #334155; font: inherit; font-size: 13px; line-height: 1.5; cursor: pointer;
            box-shadow: none; text-shadow: none;
        }
        .ustc-bb-filters button:hover { border-color: #7185a2; background: #eef2f7; }
        .ustc-bb-filters button[aria-pressed="true"] { color: #fff; background: #243e63; border-color: #243e63; }
        .ustc-bb-filter-count { font-size: 17px; font-weight: 700; line-height: 1.2; font-variant-numeric: tabular-nums; }
        .ustc-bb-hint {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            max-width: 100%;
            margin: 0;
            padding: 5px 10px;
            border: 1px solid transparent;
            border-radius: 7px;
            font-size: 12px;
            font-weight: 600;
            line-height: 1.6;
            text-align: left;
            white-space: normal;
            overflow-wrap: anywhere;
            vertical-align: middle;
            user-select: none;
            box-shadow: none;
            text-shadow: none;
        }
        .ustc-bb-hint::before { content: ""; flex: 0 0 6px; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
        /* 查询中的圆点轻微呼吸，区分「正在查」与「卡住了」；尊重系统减少动态效果设置。 */
        @keyframes ustc-bb-pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .3; transform: scale(.6); } }
        .ustc-bb-hint-busy::before { animation: ustc-bb-pulse 1.4s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .ustc-bb-hint-busy::before { animation: none; } }
        .ustc-bb-ignore, .ustc-bb-refresh {
            appearance: none; min-height: 32px; padding: 4px 9px; margin: 0;
            border: 1px solid #cbd5e1; border-radius: 6px; background: #fff;
            color: #52627a; font-size: 12px; font-weight: 400; line-height: 1.6;
            cursor: pointer; box-shadow: none; text-shadow: none; white-space: nowrap;
        }
        .ustc-bb-ignore:hover:not(:disabled), .ustc-bb-refresh:hover:not(:disabled) { color: #17365d; border-color: #7185a2; background: #eef2f7; }
        .ustc-bb-ignore:disabled { cursor: wait; color: #66758a; background: #f1f4f8; }
        .ustc-bb-refresh { margin-top: 12px; padding: 4px 12px; }
        .ustc-bb-refresh:disabled { cursor: default; color: #8a97a8; background: #f1f4f8; }
        .ustc-bb-hw-actions { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 8px; max-width: 100%; vertical-align: middle; }
        .ustc-bb-hint-0, .ustc-bb-hint-4 { color: #475569; background: #edf1f5; }
        .ustc-bb-hint-1 { color: #166534; background: #e8f5ec; }
        .ustc-bb-hint-2 { color: #b42318; background: #fff0ed; }
        .ustc-bb-hint-3 { color: #854d0e; background: #fff6d9; }
        .ustc-bb-hint-5 { color: #1d4ed8; background: #eaf1ff; }
        .ustc-bb-ignore:focus-visible, .ustc-bb-refresh:focus-visible, .ustc-bb-filters button:focus-visible,
        .ustc-bb-course a:focus-visible { outline: 3px solid #2563eb; outline-offset: 3px; }
        .ustc-bb-course-list { padding: 0 !important; list-style: none; }
        .ustc-bb-course-list > .ustc-bb-course {
            box-sizing: border-box; margin: 10px 0; padding: 14px 16px 14px 18px !important;
            border: 1px solid #dbe3ed; border-left: 3px solid #cbd5e1;
            border-radius: 10px; background: #fff; color: #52627a;
            line-height: 1.7; overflow-wrap: anywhere; list-style: none;
        }
        .ustc-bb-course-list > .ustc-bb-course[data-status="2"] { border-left-color: #b42318; }
        .ustc-bb-course-list > .ustc-bb-course:hover { border-color: #94a3b8; }
        .ustc-bb-course-main { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; }
        .ustc-bb-course-heading { flex: 1 1 150px; min-width: 0; }
        .ustc-bb-course-heading > a { display: block; color: #17365d; font-size: 14px; font-weight: 600; line-height: 1.6; }
        .ustc-bb-course-main > .ustc-bb-hint { flex: 0 0 auto; }
        .ustc-bb-course .ustc-bb-course-code { display: block; margin-top: 4px; color: #617089; font-size: 11px; font-weight: 400; line-height: 1.5; overflow-wrap: anywhere; }
        /* 徽章只放短状态；「已忽略 N 项」「N 项待确认」等补充说明放在这一行，避免徽章在窄列里换成多行。 */
        .ustc-bb-course .ustc-bb-course-note { display: block; margin-top: 2px; color: #617089; font-size: 11px; font-weight: 400; line-height: 1.5; overflow-wrap: anywhere; }
        .ustc-bb-course .ustc-bb-course-note:empty { display: none; }
        .ustc-bb-course-main > .ustc-bb-hint { white-space: nowrap; }
        .ustc-bb-assignment { border-radius: 10px; }
        .ustc-bb-assignment h3 { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; line-height: 1.8; overflow-wrap: anywhere; }
        .ustc-bb-assignment h3 > a { min-width: 0; }
        .ustc-bb-assignment[data-status="2"] { box-shadow: inset 3px 0 #b42318; }
        .ustc-bb-ignored { background: #f8fafc; }
        .ustc-bb-ignored > .details { display: none; }
        .ustc-bb-assignment[hidden] { display: none !important; }
        .ustc-bb-empty { margin: 16px 0; padding: 24px; text-align: center; color: #52627a; background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 10px; }
        @media (max-width: 480px) {
            .ustc-bb-overview { padding: 12px; }
            .ustc-bb-filters { gap: 6px; }
            .ustc-bb-filters button { padding: 6px 10px; }
            .ustc-bb-course-list > .ustc-bb-course { padding: 12px 12px 12px 16px !important; }
        }
    `;
    document.head.appendChild(css);

    // 0: 查询中  1: 已提交  2: 未提交  3: 查询错误  4: 已忽略  5: 已评分
    const hintText = ['查询中', '已提交', '未提交', '查询错误', '已忽略', '已评分'];

    function createOverview(list, title, labels = []) {
        const panel = document.createElement('section');
        panel.className = 'ustc-bb-overview';
        panel.setAttribute('aria-label', title);
        const heading = panel.appendChild(document.createElement('h3'));
        heading.textContent = title;
        const stats = document.createElement('dl');
        if (labels.length) {
            stats.className = 'ustc-bb-stats';
            panel.appendChild(stats);
        }
        const values = labels.map(label => {
            const stat = stats.appendChild(document.createElement('div'));
            stat.className = 'ustc-bb-stat';
            stat.appendChild(document.createElement('dt')).textContent = label;
            const value = stat.appendChild(document.createElement('dd'));
            value.textContent = '—';
            return value;
        });
        const note = panel.appendChild(document.createElement('p'));
        note.setAttribute('role', 'status');
        list.before(panel);
        return { panel, values, note };
    }

    function getIgnored(courseId) {
        try {
            return JSON.parse(localStorage.getItem('ustc-bb-ignored:' + courseId) || '[]');
        } catch (e) {
            return [];
        }
    }

    // 先回填已确认过的状态，后台仍用批量页面重新核验；打开单项作业时失效。
    function getSubmitted() {
        try {
            return JSON.parse(localStorage.getItem('ustc-bb-submitted') || '{}');
        } catch (e) {
            return {};
        }
    }

    function markSubmitted(contentId, submitted, status = 1, extra = null) {
        if (!contentId) return;
        try {
            const all = getSubmitted();
            const cached = all[contentId];
            if (submitted && (!cached || cached.s !== status || cached.e !== extra)) {
                all[contentId] = { s: status, e: extra };
                localStorage.setItem('ustc-bb-submitted', JSON.stringify(all));
            } else if (!submitted && cached) {
                // 作业区实时查询发现仍为未提交（如教师清空了提交），从缓存移除
                delete all[contentId];
                localStorage.setItem('ustc-bb-submitted', JSON.stringify(all));
            }
        } catch (e) { /* ignore */ }
    }

    const CACHE_SCHEMA = 3;
    const SNAPSHOT_MAX_AGE = 5 * 60 * 1000;

    function readCourseCache() {
        try {
            const raw = JSON.parse(localStorage.getItem('ustc-bb-portal') || 'null');
            if (!raw?.data || typeof raw.data !== 'object') return {};
            if (raw.schema === CACHE_SCHEMA) return raw.data;
            // 旧版可能漏查子目录，只保留入口，不能继承计数或状态。
            const data = {};
            for (const [courseId, entry] of Object.entries(raw.data)) {
                if (entry?.url) data[courseId] = { url: entry.url };
            }
            return data;
        } catch (e) {
            return {};
        }
    }

    function saveCourseCache(courseId, result) {
        try {
            const data = readCourseCache();
            const complete = !result.failed && !result.pending;
            data[courseId] = { ...result, u: complete ? result.u : null, t: Date.now() };
            localStorage.setItem('ustc-bb-portal', JSON.stringify({ schema: CACHE_SCHEMA, data }));
        } catch (e) { /* ignore */ }
    }

    // 使主页缓存中某门课的条目失效（忽略/提交作业后数目会变）
    function invalidatePortal(courseId) {
        try {
            const data = readCourseCache();
            if (!data[courseId]) return;
            data[courseId] = { url: data[courseId].url };
            localStorage.setItem('ustc-bb-portal', JSON.stringify({ schema: CACHE_SCHEMA, data }));
        } catch (e) { /* ignore */ }
    }

    // 门户和作业区共享逐项状态，切换页面时立即显示上次结果，同时重新核验。
    function syncPortalCount(courseId, unsub, url, entries = [], folderFailures = 0) {
        const states = {};
        for (const entry of entries) {
            if (entry.contentId && [1, 2, 5].includes(entry.status)) {
                states[entry.contentId] = { s: entry.status, e: entry.extra };
            }
        }
        saveCourseCache(courseId, { u: unsub, hw: true, url, states, total: entries.length,
            ignored: entries.filter(entry => entry.ignored).length, pending: 0,
            failed: folderFailures + entries.filter(entry => entry.status === 3).length });
    }

    function ignoreHw(courseId, contentId, ignore) {
        let ignored = getIgnored(courseId);
        if (ignore && !ignored.includes(contentId)) {
            ignored.push(contentId);
            log(`Ignoring "${courseId}/${contentId}"...`);
        } else if (!ignore && ignored.includes(contentId)) {
            ignored = ignored.filter((v) => v != contentId);
            log(`Un-ignoring "${courseId}/${contentId}"...`);
        }
        if (ignored.length) localStorage.setItem('ustc-bb-ignored:' + courseId, JSON.stringify(ignored));
        else localStorage.removeItem('ustc-bb-ignored:' + courseId);
    }

    // 单项复查最多占一半连接，给其他课程的入口、列表和批量状态留出位置。
    const MAX_CONCURRENT = 6;
    const MAX_SLOW_FETCHES = 3;
    const FETCH_TIMEOUT = 12000;
    let activeFetches = 0;
    let activeSlowFetches = 0;
    const fetchQueue = [];
    function pumpFetchQueue() {
        while (activeFetches < MAX_CONCURRENT && fetchQueue.length) {
            const index = fetchQueue.findIndex(job => !job.slow || activeSlowFetches < MAX_SLOW_FETCHES);
            if (index < 0) break;
            const [job] = fetchQueue.splice(index, 1);
            activeFetches++;
            if (job.slow) activeSlowFetches++;
            runFetch(job);
        }
    }
    async function runFetch(job) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
        try {
            const response = await fetch(job.url, { signal: controller.signal });
            if (!response.ok) {
                const error = new Error(`HTTP ${response.status} ${response.statusText}`);
                error.status = response.status;
                controller.abort();
                throw error;
            }
            // 超时和并发限制覆盖读取正文，不能收到响应头就释放连接。
            job.resolve(await response.text());
        } catch (error) {
            job.reject(error);
        } finally {
            clearTimeout(timer);
            activeFetches--;
            if (job.slow) activeSlowFetches--;
            pumpFetchQueue();
        }
    }
    function limitedFetch(url, slow) {
        return new Promise((resolve, reject) => {
            fetchQueue.push({ url, slow, resolve, reject });
            pumpFetchQueue();
        });
    }

    // 临时故障重试一次；超时、无权限和不存在的页面直接结束，避免翻倍等待。
    async function fetchWithRetry(url, slow = false) {
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                return await limitedFetch(url, slow);
            } catch (e) {
                console.warn(`[USTC BB Helper] Fetch "${url}" failed:`, e);
                if (e.name === 'AbortError' || (e.status >= 400 && e.status < 500)) break;
            }
        }
        return null;
    }

    async function queryStatus(link) {
        try {
            const html = await fetchWithRetry(link, true);
            if (html === null) return [3, null];
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const title = doc.getElementById('pageTitleText')?.textContent?.trim() ?? '';
            if (/^(上载作业|Upload Assignment)/i.test(title)) {
                return [2, null];
            } else if (/^(复查提交历史记录|Review Submission History)/i.test(title)) {
                const grade = doc.getElementById('aggregateGrade');
                const suffix = doc.getElementById('aggregateGrade_pointsPossible');
                const score = grade ? parseFloat(grade.value) : NaN;
                if (!isNaN(score)) {
                    return [5, `${score}${suffix ? suffix.textContent.trim() : ''}`];
                }
                return [1, null];
            }
            return [3, null];
        } catch (e) {
            console.warn(`[USTC BB Helper] Query "${link}" failed:`, e);
            return [3, null];
        }
    }

    const normalizeName = name => name.replace(/\s+/g, ' ').trim();

    // 「我的成绩」一次返回全课状态。只匹配唯一的作业标题，不猜测重名或未知状态。
    async function queryGradeStatuses(courseId) {
        const statuses = new Map();
        const html = await fetchWithRetry(`/webapps/bb-mygrades-BBLEARN/myGrades?course_id=${encodeURIComponent(courseId)}&stream_name=mygrades&is_stream=false&callback=portal`);
        if (html === null) return statuses;
        const doc = new DOMParser().parseFromString(html, 'text/html');
        for (const row of doc.querySelectorAll('#grades_wrapper > .row')) {
            if (row.classList.contains('calculatedRow')) continue;
            const cell = row.querySelector('.gradable');
            if (!cell || !/^(作业|Assignment)$/i.test(row.querySelector('.itemCat')?.textContent.trim() || '')) continue;
            const title = cell.cloneNode(true);
            title.querySelectorAll('.activityType, .itemCat, .eval-links').forEach(node => node.remove());
            const name = normalizeName(title.textContent);
            if (!name) continue;
            const activity = row.querySelector('.activity .activityType')?.textContent.trim() || '';
            const grade = row.querySelector('.grade > .grade')?.textContent.trim() || '';
            const history = cell.querySelector('a[onclick*="showHistory"], a[href*="showHistory"]');
            const needsGrading = row.querySelector('.gradeStatus img[src*="needs_grading"]');
            let result = null;
            if (needsGrading || row.classList.contains('submitted_item_row') || /^(已提交|Submitted)$/i.test(activity) || history) {
                const score = parseFloat(grade);
                const suffix = row.querySelector('.pointsPossible')?.textContent.trim() || '';
                result = Number.isFinite(score) ? [5, `${score}${suffix ? ' ' + suffix : ''}`] : [1, null];
            } else if (row.classList.contains('upcoming_item_row') && /^(尚未评分|Not graded)$/i.test(activity)
                && grade === '-' && !row.querySelector('.gradeStatus img, .gradeStatus .tooltip')) {
                result = [2, null];
            }
            // 重名即使状态相同也不能确定对应关系，留给单项查询。
            statuses.set(name, statuses.has(name) ? null : result);
        }
        return statuses;
    }

    async function refreshStatuses(entries, onResult, allEntries = entries) {
        const courseIds = new Set(entries.map(entry => entry.courseId));
        // BB 的 Prototype 1.7 把 Array.from 替换成只支持 length 的 $A，
        // Array.from(Set, mapper) 会静默返回 []，必须使用原生迭代语法。
        await Promise.all([...courseIds].map(async courseId => {
            const courseEntries = entries.filter(entry => entry.courseId === courseId);
            const grades = await queryGradeStatuses(courseId);
            await Promise.all(courseEntries.map(async entry => {
                const name = normalizeName(entry.name);
                const unique = allEntries.filter(other => other.courseId === courseId && normalizeName(other.name) === name).length === 1;
                const result = (unique && grades.get(name)) || await queryStatus(entry.link);
                const [status, extra] = result;
                if (status === 1 || status === 5) markSubmitted(entry.contentId, true, status, extra);
                else if (status === 2) markSubmitted(entry.contentId, false);
                onResult(entry, result);
            }));
        }));
    }

    function isListPath(pathname) {
        return /^\/webapps\/blackboard\/content\/(?:listContent(?:Editable)?|contentWrapper)\.jsp$/i.test(pathname);
    }

    function contentList(doc) {
        return doc.querySelector('#content_listContainer, #contentList, .contentList');
    }

    // 同一目录的普通版和编辑版共用一个键。wrapper 和内层列表可能共用 content_id。
    function folderKey(url) {
        const id = url.searchParams.get('content_id') || url.pathname + url.search;
        return /contentWrapper\.jsp$/i.test(url.pathname) ? 'wrapper:' + id : id;
    }

    function readItems(container, base, courseId, frames = false) {
        const items = [];
        const rows = frames ? container.querySelectorAll('iframe[src], frame[src]') : container.children;
        for (const hw of rows) {
            const a = frames ? hw : hw.querySelector('h3 a[href]') || hw.querySelector(':scope > a[href]');
            const raw = a?.getAttribute(frames ? 'src' : 'href')?.trim();
            if (!raw || raw.startsWith('#')) continue;
            let url;
            try { url = new URL(raw, base); } catch { continue; }
            if (url.origin !== location.origin) continue;
            const cid = url.searchParams.get('course_id');
            if (cid && cid !== courseId) continue;
            const contentId = url.searchParams.get('content_id');
            if (isListPath(url.pathname) && cid === courseId) {
                items.push({ hw, a, url, folder: folderKey(url) });
            } else if (url.pathname.startsWith('/webapps/assignment/')) {
                items.push({ hw, a, url, contentId, name: a.textContent.trim() });
            }
        }
        return items;
    }

    async function loadItems(url, courseId) {
        const html = await fetchWithRetry(url);
        if (html === null) return null;
        const doc = new DOMParser().parseFromString(html, 'text/html');
        if (doc.querySelector('#login, form[action*="login"]')) return null;
        const list = contentList(doc);
        if (list) return readItems(list, url, courseId);
        // 未识别到列表或内容框架时保留失败标记，不能按空目录处理。
        const frames = readItems(doc, url, courseId, true);
        return frames.length ? frames : null;
    }

    // 先按层读取目录，再按可达关系汇总。共享目录只请求一次，但每个入口都能显示其状态。
    async function scanHomework(courseId, rootUrl, rows) {
        const ignored = new Set(getIgnored(courseId));
        const rootKey = folderKey(new URL(rootUrl));
        const pages = new Map([[rootKey, rows]]);
        const assignments = new Map();
        let level = rows;
        while (level.length) {
            const next = [];
            for (const item of level) {
                if (item.folder) {
                    if (pages.has(item.folder) || pages.size >= 500) continue;
                    pages.set(item.folder, null);
                    next.push(item);
                } else {
                    const key = item.contentId || item.url.href;
                    if (!assignments.has(key)) {
                        assignments.set(key, { courseId, contentId: item.contentId, name: item.name,
                            link: item.url.href, ignored: ignored.has(item.contentId) });
                    }
                    item.entry = assignments.get(key);
                }
            }
            const results = await Promise.all(next.map(async item => {
                const children = await loadItems(item.url.href, courseId);
                pages.set(item.folder, children);
                return children || [];
            }));
            level = results.flat();
        }
        const failures = new Set();
        for (const row of rows) {
            if (!row.folder) continue;
            const seen = new Set([rootKey]);
            const members = new Set();
            const queue = [row.folder];
            row.failed = 0;
            for (const key of queue) {
                if (seen.has(key)) continue;
                seen.add(key);
                const children = pages.get(key);
                if (!children) {
                    failures.add(key);
                    row.failed++;
                    continue;
                }
                for (const child of children) {
                    if (child.folder) queue.push(child.folder);
                    else members.add(child.entry);
                }
            }
            row.members = [...members];
        }
        return { entries: [...assignments.values()], failed: failures.size };
    }

    async function findHomework(courseId) {
        try {
            const html = await fetchWithRetry(`/webapps/blackboard/execute/launcher?type=Course&id=${encodeURIComponent(courseId)}&url=`);
            if (html === null) return { u: 0, hw: true, url: null, failed: 1 };
            const doc = new DOMParser().parseFromString(html, 'text/html');
            if (doc.querySelector('#login, form[action*="login"]')) return { u: 0, hw: true, url: null, failed: 1, expired: true };
            const anchors = [...doc.querySelectorAll('a[href*="listContent.jsp"], a[href*="listContentEditable.jsp"], a[href*="contentWrapper.jsp"]')];
            // 不再回退到任意首个栏目，避免递归扫描整门课的资料区。
            const hwAnchor = anchors.find(a => a.textContent.includes('作业区'))
                || anchors.find(a => /作业|homework|assignments?/i.test(a.textContent));
            if (!hwAnchor) return { u: 0, hw: false, url: null };
            const hwUrl = new URL(hwAnchor.getAttribute('href'), location.origin);
            if (hwUrl.origin !== location.origin || hwUrl.searchParams.get('course_id') !== courseId) {
                return { u: 0, hw: true, url: null, failed: 1 };
            }
            return { u: 0, hw: true, url: hwUrl.href };
        } catch (e) {
            console.warn(`[USTC BB Helper] Query course "${courseId}" failed:`, e);
            return { u: 0, hw: true, url: null, failed: 1 };
        }
    }

    async function countUnsubmitted(courseId, cachedUrl, onProgress) {
        let result = cachedUrl ? { u: 0, hw: true, url: cachedUrl } : await findHomework(courseId);
        onProgress({ ...result, pending: result.hw && !result.failed ? 1 : 0 });
        if (!result.hw || result.failed) return result;
        let rows = await loadItems(result.url, courseId);
        // 作业区入口可能被老师调整；旧链接失效时重新发现一次。
        if (!rows && cachedUrl) {
            result = await findHomework(courseId);
            onProgress({ ...result, pending: result.hw && !result.failed ? 1 : 0 });
            if (!result.hw || result.failed) return result;
            rows = await loadItems(result.url, courseId);
        }
        if (!rows) return { ...result, failed: 1 };
        const { entries, failed } = await scanHomework(courseId, result.url, rows);
        const unknown = entries.filter(entry => !entry.ignored);
        const progress = { ...result, pending: unknown.length, failed, states: {}, total: entries.length,
            ignored: entries.length - unknown.length };
        onProgress({ ...progress });
        if (unknown.length) await refreshStatuses(unknown, (entry, [status, extra]) => {
            if (entry.contentId && [1, 2, 5].includes(status)) progress.states[entry.contentId] = { s: status, e: extra };
            if (status === 2) progress.u++;
            else if (status === 3) progress.failed++;
            progress.pending--;
            onProgress({ ...progress });
        }, entries);
        // 即使底层任务意外漏回调，也不能把初始的 0 当成已完成的统计。
        if (progress.pending) {
            progress.failed += progress.pending;
            progress.pending = 0;
        }
        return progress;
    }

    // ---------- 作业区：标注每个作业的提交状态 ----------
    function renderFolder(row, mode, filtering) {
        const { members, hint, hw } = row;
        if (!members) return; // 目录仍在读取，保持「查询中」
        const pending = members.some(entry => entry.refreshing);
        const failed = row.failed || members.some(entry => entry.status === 3);
        const count = members.filter(entry => entry.status === 2).length;
        const ignored = members.filter(entry => entry.ignored).length;
        const status = count ? 2 : pending ? 0 : failed ? 3 : ignored === members.length ? 4 : 1;
        const labels = [];
        if (count) labels.push(`未提交 ${count}`);
        if (pending) labels.push('核验中');
        if (failed) labels.push('查询未完成');
        if (!labels.length && !members.length) labels.push('暂无作业');
        else if (!labels.length && ignored < members.length) labels.push('已交齐');
        if (ignored) labels.push(`已忽略 ${ignored}`);
        hint.textContent = labels.join(' · ');
        hint.className = `ustc-bb-hint ustc-bb-hint-${status}${pending ? ' ustc-bb-hint-busy' : ''}`;
        hw.dataset.status = status;
        // 没查完整的文件夹里可能还有符合条件的作业，筛选时不能藏起来。
        hw.hidden = filtering && !failed && !members.some(mode.matches);
    }

    async function initHwList() {
        const url = new URL(location.href);
        const courseId = url.searchParams.get('course_id');
        const hwList = contentList(document);
        if (!courseId || !hwList) return;
        const rows = readItems(hwList, url, courseId);
        const title = document.getElementById('pageTitleText');
        const snapshot = readCourseCache()[courseId];
        const folders = rows.filter(row => row.folder);
        // 只沿作业区向下查，避免在普通课件目录中发起整棵目录树的请求。
        const prefix = 'ustc-bb-folder:' + courseId + ':';
        let inHomework = false;
        try { inHomework = !!sessionStorage.getItem(prefix + folderKey(url)); } catch { /* ignore */ }
        const breadcrumb = document.querySelector('#crumb, #breadcrumbs, .breadcrumbs');
        const isRoot = (snapshot?.url && folderKey(new URL(snapshot.url)) === folderKey(url))
            || (!inHomework && (title?.firstElementChild || title)?.textContent.trim() === '作业区');
        if (!isRoot && !inHomework && !breadcrumb?.textContent.includes('作业区') && !rows.some(row => !row.folder)) return;
        for (const row of folders) {
            if (row.folder !== folderKey(url)) {
                try { sessionStorage.setItem(prefix + row.folder, '1'); } catch { /* ignore */ }
            }
            row.hint = document.createElement('span');
            row.hint.className = 'ustc-bb-hint ustc-bb-hint-0 ustc-bb-hint-busy';
            row.hint.textContent = '查询中';
            row.a.after(row.hint);
            row.hw.classList.add('ustc-bb-assignment');
        }
        // 本页作业在首次等待之前就已登记，先显示和查询它们，不等文件夹读完。
        const scan = scanHomework(courseId, url, rows);
        const direct = rows.filter(row => row.entry);
        const entries = [...new Set(direct.map(row => row.entry))];
        let scanning = folders.length > 0;
        let folderFailures = 0;
        if (!entries.length && !folders.length) {
            if (isRoot) syncPortalCount(courseId, 0, location.href);
            return;
        }

        const submitted = getSubmitted();
        const recent = snapshot?.t && Date.now() - snapshot.t < SNAPSHOT_MAX_AGE;
        function restoreEntry(entry) {
            const { contentId, ignored } = entry;
            const cached = contentId ? (recent && snapshot.states?.[contentId]) || submitted[contentId] : null;
            entry.status = ignored ? 4 : cached && [1, 2, 5].includes(cached.s) ? cached.s : 0;
            entry.extra = entry.status === 5 ? cached.e : null;
            entry.refreshing = !ignored;
        }
        entries.forEach(restoreEntry);
        for (const row of direct) {
            const actions = document.createElement('span');
            actions.className = 'ustc-bb-hw-actions';
            row.hint = actions.appendChild(document.createElement('span'));
            row.toggle = actions.appendChild(document.createElement('button'));
            row.toggle.type = 'button';
            row.toggle.className = 'ustc-bb-ignore';
            row.a.after(actions);
            row.hw.classList.add('ustc-bb-assignment');
        }

        const overview = createOverview(hwList, '作业概览');
        const filters = document.createElement('div');
        overview.note.before(filters);
        filters.className = 'ustc-bb-filters';
        filters.setAttribute('role', 'group');
        filters.setAttribute('aria-label', '筛选作业');
        const modes = [
            { label: '全部', matches: () => true },
            { label: '待提交', matches: entry => entry.status === 2 },
            { label: '已完成', matches: entry => entry.status === 1 || entry.status === 5 },
            { label: '已忽略', matches: entry => entry.status === 4 },
        ];
        let activeFilter = 0;
        const filterButtons = modes.map((mode, index) => {
            const button = filters.appendChild(document.createElement('button'));
            button.type = 'button';
            button.appendChild(document.createElement('span')).textContent = mode.label;
            const count = button.appendChild(document.createElement('span'));
            count.className = 'ustc-bb-filter-count';
            button.addEventListener('click', () => {
                activeFilter = index;
                render();
            });
            return { button, count };
        });
        const empty = document.createElement('p');
        empty.className = 'ustc-bb-empty';
        empty.hidden = true;
        hwList.after(empty);

        function render() {
            const totals = modes.map(mode => entries.filter(mode.matches).length);
            const pending = entries.filter(entry => entry.status === 0 || entry.refreshing).length;
            const failed = folderFailures + entries.filter(entry => entry.status === 3).length;
            overview.note.textContent = scanning
                ? `已找到 ${entries.length} 项作业 · 正在读取文件夹…`
                : pending ? `共 ${entries.length} 项作业 · 正在核验 ${pending} 项，上次结果仅供参考…`
                : `${folderFailures ? '已查到' : '共'} ${entries.length} 项作业 · ${failed ? `${failed} 项查询失败，请打开对应条目确认` : '状态已更新，已忽略作业不计入待提交'}`;
            filterButtons.forEach(({ button, count }, index) => {
                count.textContent = totals[index];
                button.setAttribute('aria-pressed', String(activeFilter === index));
                button.setAttribute('aria-label', `${modes[index].label} ${totals[index]}`);
            });
            for (const folder of folders) renderFolder(folder, modes[activeFilter], activeFilter !== 0);
            for (const { hw, hint, toggle, entry } of direct) {
                const { status, extra, ignored, name } = entry;
                const hidden = !modes[activeFilter].matches(entry);
                // 在禁用按钮/隐藏行之前转移焦点，避免键盘用户的焦点落回页面顶部。
                if ((hidden && hw.contains(document.activeElement)) || ((status === 0 || entry.refreshing) && toggle === document.activeElement)) {
                    filterButtons[activeFilter].button.focus();
                }
                hint.className = `ustc-bb-hint ustc-bb-hint-${status}${status === 0 || entry.refreshing ? ' ustc-bb-hint-busy' : ''}`;
                hint.textContent = `${hintText[status]}${extra ? ' ' + extra : ''}${entry.refreshing && status !== 0 ? ' · 核验中' : ''}`;
                toggle.disabled = status === 0 || entry.refreshing;
                toggle.textContent = ignored ? '恢复' : '忽略';
                toggle.title = status === 0 || entry.refreshing ? '正在核验作业状态，请稍候'
                    : ignored ? '恢复显示并重新查询状态' : '忽略后收起详情，不计入待提交数量';
                toggle.setAttribute('aria-label', `${ignored ? '恢复' : '忽略'}作业：${name}`);
                hw.classList.toggle('ustc-bb-ignored', ignored);
                hw.dataset.status = status;
                hw.hidden = hidden;
            }
            empty.hidden = totals[activeFilter] > 0 || (activeFilter === 0 && folders.length > 0);
            empty.textContent = scanning || pending ? '正在查询作业，请稍候…'
                : failed ? `当前筛选下没有已查到的作业，另有 ${failed} 项查询失败待确认。` : '当前筛选下没有作业。';
        }

        function syncPortal() {
            if (!isRoot || scanning || entries.some(entry => entry.status === 0 || entry.refreshing)) return;
            const unsub = entries.filter(entry => entry.status === 2).length;
            syncPortalCount(courseId, unsub, location.href, entries, folderFailures);
        }

        async function refresh(toRefresh) {
            const token = {};
            for (const entry of toRefresh) {
                entry.refreshToken = token;
                entry.refreshing = true;
                if (entry.status === 4 || entry.status === 3) {
                    entry.status = 0;
                    entry.extra = null;
                }
            }
            render();
            await refreshStatuses(toRefresh, (entry, result) => {
                if (entry.refreshToken !== token) return;
                [entry.status, entry.extra] = result;
                entry.refreshing = false;
                render();
                syncPortal();
            }, entries);
            for (const entry of toRefresh) {
                if (entry.refreshToken === token && entry.refreshing) {
                    entry.status = 3;
                    entry.refreshing = false;
                }
            }
            render();
            syncPortal();
        }

        for (const { entry, toggle } of direct) {
            toggle.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                if (entry.status === 0 || entry.refreshing) return;
                ignoreHw(entry.courseId, entry.contentId, !entry.ignored);
                invalidatePortal(entry.courseId);
                entry.ignored = !entry.ignored;
                if (entry.ignored) {
                    entry.status = 4;
                    entry.extra = null;
                    render();
                    syncPortal();
                } else {
                    refresh([entry]);
                }
            });
        }
        function refreshList() {
            const toRefresh = entries.filter(entry => !entry.ignored);
            if (toRefresh.length) refresh(toRefresh);
            else {
                render();
                syncPortal();
            }
        }
        // 从子目录或作业页后退时，浏览器可能直接恢复旧 DOM。
        window.addEventListener('pageshow', event => {
            if (!event.persisted) return;
            const ignored = new Set(getIgnored(courseId));
            for (const entry of entries) {
                entry.ignored = ignored.has(entry.contentId);
                if (entry.ignored) {
                    entry.refreshToken = null;
                    entry.refreshing = false;
                    entry.status = 4;
                    entry.extra = null;
                }
            }
            refreshList();
        });
        refreshList();
        if (!scanning) return;

        const result = await scan;
        const known = new Set(entries);
        const added = result.entries.filter(entry => !known.has(entry));
        added.forEach(restoreEntry);
        entries.push(...added);
        folderFailures = result.failed;
        scanning = false;
        // 文件夹里出现同名作业时，先前按唯一标题得到的结果不再可靠，一并重查。
        const names = new Set(added.map(entry => normalizeName(entry.name)));
        const toRefresh = entries.filter(entry => !entry.ignored && names.has(normalizeName(entry.name)));
        if (toRefresh.length) refresh(toRefresh);
        else {
            render();
            syncPortal();
        }
    }

    // ---------- 主页「当前学期课程」：按未提交作业数排序 ----------
    function initPortal() {
        const h2 = [...document.querySelectorAll('h2')]
            .find(e => e.textContent.includes('当前学期课程'));
        if (!h2) return;
        const mod = h2.closest('.portlet');
        const ul = mod?.querySelector('ul.courseListing');
        if (!ul) return;

        const items = [...ul.children].map(li => {
            const a = li.querySelector('a[href*="type=Course"]');
            if (!a) return null;
            let courseId = null;
            try {
                courseId = new URL(a.href, location.origin).searchParams.get('id');
            } catch (e) { /* ignore */ }
            if (!courseId) return null;
            // 仅拆分可识别的课程编号前缀；没有编号或含其他节点的链接保持原内容。
            const match = a.textContent.trim().match(/^([A-Za-z0-9][A-Za-z0-9._-]*\.\d{4}[A-Za-z]{2})\s*[:：]\s*(.+)$/);
            let code = null;
            if (match && a.childNodes.length === 1 && a.firstChild.nodeType === Node.TEXT_NODE) {
                a.textContent = match[2];
                code = document.createElement('span');
                code.className = 'ustc-bb-course-code';
                code.textContent = match[1];
            }
            const main = document.createElement('div');
            main.className = 'ustc-bb-course-main';
            a.before(main);
            const heading = main.appendChild(document.createElement('div'));
            heading.className = 'ustc-bb-course-heading';
            heading.appendChild(a);
            if (code) heading.appendChild(code);
            const note = heading.appendChild(document.createElement('span'));
            note.className = 'ustc-bb-course-note';
            const badge = main.appendChild(document.createElement('span'));
            badge.className = 'ustc-bb-hint ustc-bb-hint-0 ustc-bb-hint-busy';
            badge.textContent = '查询中';
            li.classList.add('ustc-bb-course');
            return { li, a, courseId, badge, note, unsub: 0, hasHw: true, ready: false, pending: 0, failed: 0 };
        }).filter(Boolean);
        if (!items.length) return;
        ul.classList.add('ustc-bb-course-list');
        const overview = createOverview(ul, '课程概览', ['已确认待交', '待办课程', '当前课程']);
        const retry = overview.panel.appendChild(document.createElement('button'));
        retry.type = 'button';
        retry.className = 'ustc-bb-refresh';
        retry.textContent = '刷新作业状态';

        function updateOverview() {
            const pending = items.filter(item => !item.ready).length;
            const failed = items.filter(item => item.ready && item.failed).length;
            const unsubTotal = items.reduce((sum, item) => sum + Math.max(0, item.unsub), 0);
            overview.values[0].textContent = unsubTotal;
            // 只有确实有待交作业时才标红，0 不应该看起来像警告。
            overview.values[0].classList.toggle('ustc-bb-stat-alert', unsubTotal > 0);
            overview.values[1].textContent = items.filter(item => item.unsub > 0).length;
            overview.values[2].textContent = items.length;
            overview.note.textContent = pending
                ? items.some(item => item.stale) ? `正在重新核验 ${pending} 门课程，暂时显示上次结果…`
                    : `正在查询 ${pending} 门课程，统计会自动更新…`
                : items.some(item => item.expired) ? '登录已过期，请重新登录后再点击刷新。标注「上次结果」的数字尚未重新核验。'
                : failed ? `${failed} 门课程未查完整，已查到的待交仍计入统计，可重试查询。`
                    : `最近核验 ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · 点击课程进入作业区`;
            retry.textContent = failed ? '重试未完成查询' : '刷新作业状态';
            retry.disabled = pending > 0;
        }
        updateOverview();

        // 缓存只用于先展示上次结果和直达链接，每次进入仍重新检查作业列表。
        let lastRefresh = Date.now();

        // 有上次结果时先按它排好，核验期间不动，全部查完再排一次，避免卡片在点击时移位。
        function sortCourses(force = false) {
            if (!force && items.some(item => !item.ready) && items.some(item => typeof item.previousCount === 'number')) return;
            const done = item => item.hasHw && (item.ready ? !item.failed : item.previousCount === 0);
            const key = item => item.unsub > 0 ? -item.unsub : done(item) ? 0 : 1;
            const sorted = items.slice().sort((a, b) => key(a) - key(b));
            const focused = ul.contains(document.activeElement) ? document.activeElement : null;
            sorted.forEach((item, index) => {
                if (ul.children[index] !== item.li) ul.insertBefore(item.li, ul.children[index]);
            });
            if (focused && document.activeElement !== focused) focused.focus({ preventScroll: true });
        }

        // 徽章只给一眼可扫的短状态，补充说明（核验进度、待确认、已忽略）放到标题下的灰色小字。
        function updateBadge(item) {
            let kind = 0, busy = false, label = '';
            const notes = [];
            if (!item.hasHw) {
                label = '无作业区';
            } else if (item.unsub > 0) {
                kind = 2;
                label = `未提交 ${item.unsub}`;
                if (item.stale) {
                    busy = !item.ready;
                    notes.push(busy ? '上次结果，正在重新核验'
                        : item.expired ? '上次结果，登录已过期' : '上次结果，本次查询失败');
                } else if (!item.ready) {
                    busy = true;
                    notes.push(item.pending ? `核验中，剩余 ${item.pending} 项，数量可能增加` : '核验中，数量可能增加');
                } else if (item.failed) {
                    notes.push(`另有 ${item.failed} 项查询失败待确认`);
                }
            } else if (!item.ready) {
                busy = true;
                label = '查询中';
                if (typeof item.previousCount === 'number') {
                    notes.push('上次已交齐，正在重新核验');
                } else if (item.pending) {
                    notes.push(`正在核验，剩余 ${item.pending} 项`);
                }
            } else if (!item.failed) {
                kind = 1;
                label = item.total === 0 ? '暂无作业' : '已交齐';
            } else {
                kind = 3;
                label = '查询未完成';
                notes.push(item.expired ? '登录已过期，请重新登录' : '部分请求失败，可点击上方按钮重试');
            }
            if (item.hasHw && item.ready && item.ignored) notes.push(`已忽略 ${item.ignored} 项`);
            item.badge.className = `ustc-bb-hint ustc-bb-hint-${kind}${busy ? ' ustc-bb-hint-busy' : ''}`;
            item.badge.textContent = label;
            item.note.textContent = notes.join(' · ');
            item.li.dataset.status = item.unsub > 0 ? '2' : '0';
            updateOverview();
            sortCourses();
        }

        async function queryCourse(item) {
            const cached = readCourseCache()[item.courseId];
            // 本页查到过的数字优先；上次没查完整且为 0 时不能当成已交齐，改用缓存中的完整统计。
            item.previousCount = item.queried && (item.unsub > 0 || !item.failed) ? item.unsub : cached?.u;
            item.hasHw = item.queried ? item.hasHw : cached?.hw !== false;
            item.queried = true;
            item.ready = false;
            item.failed = 0;
            item.pending = 0;
            item.expired = false;
            item.stale = item.previousCount > 0;
            item.unsub = item.stale ? item.previousCount : 0;
            if (cached?.url) {
                item.url = cached.url;
                item.a.href = cached.url;
            }
            updateBadge(item);
            const applyResult = (res, keepPrevious) => {
                item.stale = keepPrevious && item.previousCount > 0;
                item.unsub = item.stale ? item.previousCount : res.u;
                item.hasHw = res.hw;
                item.failed = (res.failed || 0) + (item.ready ? res.pending || 0 : 0);
                item.pending = res.pending || 0;
                item.total = res.total;
                item.ignored = res.ignored || 0;
                item.expired = !!res.expired;
                item.url = res.url || item.url;
                if (res.url) item.a.href = res.url;
            };
            try {
                const res = await countUnsubmitted(item.courseId, cached?.url, progress => {
                    applyResult(progress, true);
                    updateBadge(item);
                });
                // 连作业列表都没读到时，本次没有任何新信息，保留上次的数字和缓存（含作业区链接）。
                const unread = res.hw && res.failed > 0 && res.total === undefined;
                item.ready = true;
                applyResult(res, unread);
                if (!unread || (res.url && !cached?.url)) saveCourseCache(item.courseId, { ...res, failed: item.failed });
            } catch (error) {
                console.warn(`[USTC BB Helper] Query course "${item.courseId}" failed:`, error);
                item.failed = Math.max(1, item.pending);
                item.ready = true;
            }
            updateBadge(item);
            refreshChanged();
        }

        // 其他标签页忽略、打开或提交作业后，只重查受影响的课程；页面在后台时等切回来再查。
        const changed = new Set();
        function refreshChanged() {
            if (document.hidden) return;
            for (const item of items) {
                if (item.ready && changed.delete(item.courseId)) queryCourse(item);
            }
        }
        window.addEventListener('storage', event => {
            const prefix = 'ustc-bb-ignored:';
            if (event.key?.startsWith(prefix)) changed.add(event.key.slice(prefix.length));
            else if (event.key === 'ustc-bb-portal') {
                try {
                    const before = JSON.parse(event.oldValue)?.data || {};
                    const after = JSON.parse(event.newValue)?.data || {};
                    // 只认「统计被清除」。另一个主页写入新统计时不响应，避免两个主页互相触发查询。
                    for (const id of Object.keys(before)) {
                        if (before[id].t && after[id] && !after[id].t) changed.add(id);
                    }
                } catch (e) { /* ignore */ }
            }
            refreshChanged();
        });

        retry.addEventListener('click', () => {
            const failed = items.filter(item => item.ready && item.failed);
            const targets = failed.length ? failed : items;
            // 同一次重试先全部置为查询中，避免快速重复点击产生重复请求。
            targets.forEach(item => { item.ready = false; });
            updateOverview();
            lastRefresh = Date.now();
            targets.forEach(item => queryCourse(item));
        });
        function refreshAfterReturn() {
            if (items.some(item => !item.ready)) return;
            lastRefresh = Date.now();
            changed.clear();
            items.forEach(item => queryCourse(item));
        }
        window.addEventListener('pageshow', event => {
            if (event.persisted) refreshAfterReturn();
        });
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden && Date.now() - lastRefresh > 60000) refreshAfterReturn();
            refreshChanged();
        });
        items.forEach(item => queryCourse(item));
        sortCourses(true);
    }

    if (isContentList) initHwList();
    else if (isPortal) initPortal();
    else {
        // 查看/提交作业后状态可能变化，使主页缓存中该课程的数目失效
        const cid = new URLSearchParams(location.search).get('course_id');
        if (cid) invalidatePortal(cid);
        if (isAssignment) markSubmitted(new URLSearchParams(location.search).get('content_id'), false);
    }
})();
