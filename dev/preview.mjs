import { pathToFileURL } from 'node:url';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

// Local fixtures only: no requests to Blackboard or external assets.
const portalPath = '/webapps/portal/execute/tabs/tabAction';
const listPath = '/webapps/blackboard/content/listContent.jsp';
const launcherPath = '/webapps/blackboard/execute/launcher';
const assignmentPath = '/webapps/assignment/uploadAssignment';
const gradesPath = '/webapps/bb-mygrades-BBLEARN/myGrades';
const scriptFile = new URL('../USTC-BB-Helper.user.js', import.meta.url);
const HOUR = 36e5;
const DAY = 24 * HOUR;
const BEIJING = 8 * HOUR;
// 截止时间相对今天计算，哪天打开预览都有「今天」「两周后」和「逾期」的作业。
// [天数, 时刻]：北京时间；0：未设置；null：读不到。
const dueOf = (course, index) => {
    const value = course.dues?.[index];
    if (!Array.isArray(value)) return value ?? null;
    const [days, time = '23:59'] = value;
    const [hour, minute] = time.split(':').map(Number);
    return Math.floor((Date.now() + BEIJING) / DAY) * DAY - BEIJING + days * DAY + hour * HOUR + minute * 6e4;
};
// 与 BB 单项页面的写法一致：2027年1月10日 星期日 下午11:59
const dueText = ms => {
    const date = new Date(ms + BEIJING);
    const hour = date.getUTCHours();
    return `${date.getUTCFullYear()}年${date.getUTCMonth() + 1}月${date.getUTCDate()}日 星期${'日一二三四五六'[date.getUTCDay()]} `
        + `${hour < 12 ? '上午' : '下午'}${hour % 12 || 12}:${String(date.getUTCMinutes()).padStart(2, '0')}`;
};
const courses = [
    { id: '_103_1', title: 'MATH1007.01.2026FA: 线性代数 B', teacher: '示例教师 · 数学科学学院', states: ['submitted', 'graded'],
        names: ['第十二周习题 · 特征值与特征向量', '第十一周习题 · 线性变换'], dues: [[-2], [-9]] },
    { id: '_101_1', title: 'CS2502A.02.2026FA: 数据结构与算法', teacher: '示例教师 · 计算机科学与技术学院',
        states: ['pending', 'pending', 'submitted', 'graded', 'error', 'pending'], dues: [[0], [5], [-3], [-12], null, [9]] },
    { id: '_104_1', title: '学术交流与职业发展', teacher: '示例教师 · 公共课程', states: null },
    { id: '_102_1', title: 'MATH2006.01.2026FA: 概率论与数理统计', teacher: '示例教师 · 数学科学学院', states: ['pending', 'submitted'],
        names: ['第五次作业 · 随机变量的函数', '第四次作业 · 条件概率'], dues: [[2, '18:00'], [-5]] },
    { id: '_105_1', title: 'PHYS1004.03.2026FA: 大学物理实验', teacher: '示例教师 · 物理学院', error: true },
    { id: '_106_1', title: 'CS3001.01.2026FA: 人工智能基础：从数学原理到现代机器学习系统的设计与应用（跨学科联合课程）', teacher: '示例教师 · 人工智能与数据科学', states: ['graded'],
        names: ['实验一 · 线性回归'], dues: [[-20]] },
    { id: '_107_1', title: 'CS4001.01.2026FA: 空作业区示例', teacher: '示例教师 · 计算机科学与技术学院', states: [] },
    // 最后两项不在成绩表里，由作业页面提供时间：一项写有日期，一项的日期格式无法识别。
    { id: '_109_1', title: 'ENGL2001.05.2026FA: 学术英语写作', teacher: '示例教师 · 外语系',
        states: ['pending', 'pending', 'pending', 'pending', 'pending'], ungraded: [3, 4],
        names: ['期末论文终稿', '课堂展示反馈表', '阅读笔记（自选）', '论文初稿', '同伴互评'], dues: [[20], [-4, '12:00'], 0, [5, '20:00'], null] },
];
const titles = [
    '第三章 · 栈与队列',
    '综合实践：为校园图书馆设计一个支持检索、预约与借阅记录管理的数据结构系统',
    '第二章 · 线性表与链表',
    '第一章 · 算法复杂度分析',
    '补充练习 · 递归与分治',
    '选做作业 · 阅读与拓展',
];
const esc = (text) => String(text).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const folders = new Map([
    ['_area_1', { name: '作业区', children: ['after', 'code', 'class'], items: [] }],
    ['after', { name: '课后作业', items: [0, 2] }],
    ['code', { name: '编程作业', children: ['lab'], items: [3] }],
    ['lab', { name: '第一次实验', items: [1] }],
    ['class', { name: '课堂作业', items: [2] }],
]);
if (process.env.BB_PREVIEW_FOLDERS === '1') {
    courses.push({ id: '_108_1', title: 'CS5001.01.2026FA: 文件夹作业示例', teacher: '示例教师',
        folders, states: ['pending', 'pending', 'submitted', 'graded'], dues: [[3], [7], [-4], [-11]] });
}
// 多课、少待交，包含同名不同班、数字课号和已忽略的作业。
const manyCourses = [
    'CS2101.01.2026FA: 计算机组成原理', '011230.02.2026FA: 离散数学', 'CS1202.01.2026FA: 程序设计',
    'EE2301.01.2026FA: 电子技术实验', 'MATH2010.03.2026FA: 数值分析', 'CS2103.02.2026FA: 算法设计',
    'PHYS1010.01.2026FA: 大学物理', 'MATH2102.01.2026FA: 实变函数', 'GE1101.03.2026FA: 艺术欣赏',
    'FL2001.02.2026FA: 英语演讲', 'GE1303.01.2026FA: 科技与社会', 'FS1200.3N.2026FA: 创新实践', 'FS1200.4N.2026FA: 创新实践',
].map((title, i) => ({
    id: '_' + (201 + i) + '_1', title, teacher: '示例教师',
    states: i === 0 ? Array(4).fill('pending') : i > 6 ? null : i === 3 || i === 4 ? ['pending', 'graded'] : ['graded'],
    names: ['第六次作业', '第七次作业', '课程报告', '课程设计'], dues: [[2], [5], [8], [12]],
}));
const allCourses = [...courses, ...manyCourses];
const scenario = process.env.BB_PREVIEW_SCENARIO;
for (const course of courses) {
    if (scenario !== 'done' && scenario !== 'overdue') continue;
    if (course.error) Object.assign(course, { error: false, states: ['graded'], names: ['实验报告一'], dues: [[-15]] });
    course.states = course.states?.map((state, index) => {
        const overdue = scenario === 'overdue' && dueOf(course, index) && dueOf(course, index) < Date.now();
        return state === 'error' || (state === 'pending' && !overdue) ? 'submitted' : state;
    }) ?? null;
}
const listUrl = (id, folder = '_area_1') => `${listPath}?course_id=${id}&content_id=${folder}`;
const assignmentUrl = (id, index) => `${assignmentPath}?course_id=${id}&content_id=${id}_hw${index + 1}`;
const homeworkTitle = (course, index) => process.env.BB_PREVIEW_EDGE_CASES === '1' && course.id === '_101_1' && index < 2
    ? '重名作业' : (course.names || titles)[index] || `练习 ${index + 1}`;
const itemIcon = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect x="6" y="3" width="20" height="26" rx="2" fill="#e9edf1" stroke="#8496a8"/><path d="M11 10h10M11 15h10M11 20h7" stroke="#6b8195" stroke-width="2"/></svg>')}`;

// 配色、边距和行样式取自真实页面的实测值，用来检查助手样式与 BB 样式的冲突。
const baseCss = `
    :root { --link: #00748b; --title: transparent; }
    :root[data-theme="winter"] { --link: rgb(75, 90, 121); --title: rgb(212, 219, 229); }
    :root[data-theme="spring"] { --link: rgb(102, 140, 9); --title: transparent; }
    :root[data-theme="summer"] { --link: rgb(39, 152, 166); --title: rgb(247, 224, 178); }
    * { box-sizing: border-box; }
    body { margin: 0; color: #333; background: #f1f2f4; font: 13px/1.5 Arial, "Microsoft YaHei", sans-serif; }
    a { color: var(--link); text-decoration: none; } a:hover { text-decoration: underline; }
    header { background: #293b50; color: white; padding: 16px 28px; }
    header strong { font-size: 20px; } header span { opacity: .8; margin-left: 16px; }
    nav { display: flex; gap: 24px; padding: 12px 28px; background: white; border-bottom: 1px solid #d8dde3; }
    main { max-width: 1333px; padding: 24px; margin: auto; }
    .preview-note { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 18px; margin-bottom: 22px; color: #56616f; font-size: 12px; }
    .preview-note button, .preview-note select { font: inherit; color: #195789; background: white; border: 1px solid #bcc6d0; border-radius: 4px; padding: 4px 10px; cursor: pointer; }
    h1 { font-size: 24px; margin: 0 0 20px; }
    .portal-grid { display: grid; grid-template-columns: minmax(0, 549px) minmax(230px, 1fr); align-items: start; gap: 22px; }
    .portal-grid.portal-compact { grid-template-columns: 260px minmax(0, 1fr); }
    .portlet { background: white; border: 1px solid #ccc; min-width: 0; }
    .portlet h2 { margin: 0; padding: 8px 12px; background: var(--title); font-size: 15px; }
    /* BB 访客门户 as_2012 的默认模块。只模拟页面相关的样式，不加载外部资源。 */
    :root[data-theme="default"] body { background: #efede3; }
    :root[data-theme="default"] main { background: white; }
    :root[data-theme="default"] .portlet { color: #444; background: #efede3; }
    :root[data-theme="default"] .portlet:hover { background: white; border-color: #555; }
    :root[data-theme="default"] .portlet h2 { font-size: 14.08px; padding: 8px 8px 8px 12px; }
    :root[data-theme="default"] .portlet .portlet-body { padding: 6px 12px 12px; border-top: 1px solid #ccc; }
    .portlet h3 { margin: 9px 0 3px; padding: 2px 0; color: #555; font-size: 100%; font-weight: normal; }
    .portlet h4 { margin: 4px 0 0; padding: 1px 0 2px; color: #000; }
    .portlet a { text-decoration: none; overflow-wrap: break-word; }
    .portlet .portlet-body { padding: 12px; }
    .courseListing { margin: 0; padding: 0; list-style: none; }
    .portlet .portletList-img > li { margin: 0 0 7px; padding: 7px 0 0; border-top: 1px dotted #ccc; }
    .portlet .portletList-img > li:first-child { border-top: none; }
    .portlet .courseListing li > a { font-weight: bold; }
    .courseListing .course-meta { display: block; font-size: 12px; color: #687381; }
    .announcement { padding: 0 0 14px; margin: 0 0 14px; border-bottom: 1px solid #e3e6ea; }
    .announcement p { margin: 6px 0 0; color: #687381; }
    .container { background: white; border: 1px solid #ccc; padding: 20px 30px; }
    .contentList { margin: -20px -30px; padding: 0; list-style: none; }
    .contentList > li { position: relative; min-height: 50px; margin: 0 -1px; padding: 20px 30px; border: 1px solid transparent; border-top-color: #ccc; transition: all 200ms; }
    .contentList > li:first-child { border-top: 1px solid transparent; }
    .contentList > li:hover { background: #f6f6f6; }
    .clearfix::after { content: "."; display: block; height: 0; clear: both; visibility: hidden; }
    .item_icon { position: absolute; left: 24px; top: 12px; width: 50px; height: 50px; }
    .read > .item_icon { left: 18px; }
    .contentList .item { padding: 0 0 12px 60px; font-size: 110%; cursor: move; }
    .item h3 { float: left; margin: 0 3px 0 0; font-size: 100%; }
    .contentList .details { overflow: visible !important; height: auto !important; max-height: none !important; padding-left: 60px; }
    .moduleSample, .reorder.editmode.hideme { display: none; }
    .details p { margin: 4px 0; } .details td, .details th { border: 1px solid #ccc; padding: 4px 10px; white-space: nowrap; }
    #metadata .metaWrapper { display: table; margin: 12px 0; }
    #metadata .metaSection { display: table-cell; padding: 9px 18px; border-right: 1px solid #ddd; vertical-align: top; }
    #metadata .metaLabel { padding-bottom: 6px; color: #777; font-size: 12.8px; }
    #metadata .metaField { color: #111; font-size: 14.4px; }
    #metadata .metaSubInfo { display: block; color: #777; font-size: 12.8px; }
    @media (max-width: 650px) { .portal-grid, .portal-grid.portal-compact { grid-template-columns: minmax(0, 1fr); } main { padding: 16px 12px; } header { padding: 14px 16px; } header span { display: block; margin: 0; } nav { padding: 10px 16px; } }
`;

function shell(title, body, baseline = false, compact = false, courseId = '_101_1', folderId, many = false) {
    const compareParams = new URLSearchParams();
    if (!baseline) compareParams.set('baseline', '1');
    if (compact) compareParams.set('compact', '1');
    if (title === '作业区' || folderId) compareParams.set('course_id', courseId);
    if (folderId) compareParams.set('content_id', folderId);
    const widthParams = new URLSearchParams();
    if (baseline) widthParams.set('baseline', '1');
    if (!compact) widthParams.set('compact', '1');
    if (many) for (const params of [compareParams, widthParams]) params.set('many', '1');
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · BB 助手本地预览</title><style>${baseCss}</style></head><body>
        <header><strong>网络教学平台</strong><span>Blackboard · 本地模拟页面</span></header>
        <nav aria-label="预览导航"><a href="${portalPath}">我的主页</a><a href="${listUrl('_101_1')}">数据结构 · 作业区</a></nav>
        <main><div class="preview-note"><span>仅含虚构数据，不连接学校平台。${baseline ? '当前未加载助手。' : '正在加载仓库中的助手脚本。'}</span><button type="button" id="reset-preview">重置演示数据</button><a href="?${esc(compareParams.toString())}">${baseline ? '查看优化效果' : '查看原始页面'}</a>${title === '我的主页' ? `<a href="?${esc(widthParams.toString())}">${compact ? '查看标准门户列' : '查看 260px 窄门户列'}</a>` : ''}<label>配色 <select id="preview-theme"><option value="default">默认（无皮肤）</option><option value="winter">winter</option><option value="spring">spring</option><option value="summer">summer</option></select></label></div>${body}</main>
        <script>
            ${process.env.BB_PREVIEW_PROTOTYPE === '0' ? '' : `
            // Blackboard's Prototype 1.7 replaces the native API and ignores its mapper.
            function $A(iterable) {
                if (!iterable) return [];
                if ('toArray' in Object(iterable)) return iterable.toArray();
                var length = iterable.length || 0, results = new Array(length);
                while (length--) results[length] = iterable[length];
                return results;
            }
            Array.from = $A;
            `}
            function resetFixture() {
                for (const key of Object.keys(localStorage)) {
                    if (key.startsWith('ustc-bb-')) localStorage.removeItem(key);
                }
                localStorage.setItem('ustc-bb-ignored:_101_1', JSON.stringify(['_101_1_hw6']));
                for (const id of ['_204_1', '_205_1']) localStorage.setItem('ustc-bb-ignored:' + id, JSON.stringify([id + '_hw1']));
                ${process.env.BB_PREVIEW_LEGACY_ZERO_CACHE === '1' ? `
                // Reproduce the incomplete 1.4.6 query being persisted as today's zero.
                localStorage.setItem('ustc-bb-portal', JSON.stringify({
                    date: new Date().toLocaleDateString('sv'),
                    data: { '_102_1': { u: 0, hw: true, url: location.origin + '${listUrl('_102_1')}' } }
                }));
                ` : ''}
                localStorage.setItem('bb-preview-seeded', '1');
            }
            if (!localStorage.getItem('bb-preview-seeded')) resetFixture();
            document.getElementById('reset-preview').addEventListener('click', () => { resetFixture(); location.reload(); });
        </script>
        <script>
            // 作业区的配色由助手从主页带过去，切换后先回一次主页。
            (() => {
                const select = document.getElementById('preview-theme');
                select.value = localStorage.getItem('bb-preview-theme') || 'default';
                document.documentElement.dataset.theme = select.value;
                select.addEventListener('change', () => { localStorage.setItem('bb-preview-theme', select.value); location.reload(); });
            })();
        </script>${baseline ? '' : '<script src="/USTC-BB-Helper.user.js"></script>'}</body></html>`;
}

function portal(baseline, compact, many) {
    const rows = (many ? manyCourses : courses).map(course => `<li><a href="${launcherPath}?type=Course&id=${course.id}&url=">${esc(course.title)}</a><span class="course-meta">${esc(course.teacher)}</span></li>`).join('');
    return shell('我的主页', `<h1>我的主页</h1><div class="portal-grid${compact ? ' portal-compact' : ''}"><section class="portlet"><h2>当前学期课程</h2><div class="portlet-body"><ul class="portletList-img courseListing">${rows}</ul></div></section><aside class="portlet"><h2>通知与公告</h2><div class="portlet-body"><div class="announcement"><strong>欢迎使用网络教学平台</strong><p>课程资料、作业和学习通知可以在对应课程中查看。</p></div><div class="announcement"><strong>学习小贴士</strong><p>请及时关注各门课程的作业要求与提交状态。</p></div><a href="${listUrl('_101_1')}">打开作业区示例 →</a></div></aside></div>`, baseline, compact, undefined, undefined, many);
}

function homework(course, baseline, folderId) {
    const folder = course.folders?.get(folderId || '_area_1');
    const title = folder?.name || '作业区';
    const children = (folder?.children || []).map(id => `<li class="clearfix read"><span class="item_icon" aria-hidden="true" style="font-size:26px">📁</span><div class="item clearfix"><h3><a href="${listUrl(course.id, id)}">${course.folders.get(id).name}</a></h3></div></li>`).join('');
    const indices = folder?.items || (course.states || []).map((_, index) => index);
    // 说明里的标题、宽表格和代码块由教师编写，助手不应改变其样式，也不能让页面横向溢出。
    const rich = '<h3>提交要求</h3><table><tr><th>文件</th><th>内容</th><th>格式</th><th>命名</th><th>大小上限</th></tr><tr><td>report</td><td>设计说明、复杂度分析与测试结果</td><td>PDF</td><td>学号_姓名_综合实践报告.pdf</td><td>20 MB</td></tr></table><pre>struct Book { std::string isbn; std::string title; std::vector&lt;Record&gt; records; int available; std::optional&lt;Date&gt; due; };</pre>';
    const rows = indices.map(index => `<li id="content${index + 1}" class="clearfix read"><img class="item_icon" src="${itemIcon}" alt=""><div class="item clearfix"><h3><span class="reorder editmode hideme"><span>移动</span></span><a href="${assignmentUrl(course.id, index)}"><span>${esc(homeworkTitle(course, index))}</span></a></h3></div><div class="details"><div class="vtbegenerated"><p>请阅读课程讲义，按作业说明完成并上传解答文件。</p>${course.id === '_101_1' && index === 1 ? rich : ''}<p>附件：<a href="#instructions">作业说明.pdf</a> · 支持 PDF 格式</p></div></div><div class="moduleSample"></div></li>`).join('');
    const resource = `<li id="course-resource" class="clearfix read"><img class="item_icon" src="${itemIcon}" alt=""><div class="item clearfix"><h3><a href="#course-resource"><span>课程资料 · 作业规范与参考资料</span></a></h3></div><div class="details"><div class="vtbegenerated"><p>这是普通课程资料，不是作业；切换作业状态筛选时应始终保留。</p></div></div></li>`;
    const back = title === '作业区' ? '' : ` / <a href="${listUrl(course.id)}">作业区</a>`;
    const itemsHtml = `${children}${rows}${!folder && rows ? resource : ''}`;
    const body = itemsHtml
        ? `<ul id="content_listContainer" class="contentList">${itemsHtml}</ul>`
        : '<div class="noItems container-empty">没有要显示的内容。</div>';
    return shell(title, `<p id="crumb"><a href="${portalPath}">我的主页</a> / ${esc(course.title)}${back}</p><h1 id="pageTitleText"><span>${title}</span></h1><div class="container" id="containerdiv">${body}</div>`, baseline, false, course.id, folderId);
}

function grades(course) {
    const rows = (course.states || []).flatMap((state, index) => {
        // An omitted grade row forces the script to verify this assignment separately.
        if (state === 'error' || course.ungraded?.includes(index)) return [];
        const due = dueOf(course, index);
        const edgeCase = process.env.BB_PREVIEW_EDGE_CASES === '1';
        const draft = edgeCase && course.id === '_102_1' && index === 0;
        const manualZero = edgeCase && course.id === '_106_1';
        // Blackboard can mark an already submitted item as "upcoming" in its row class.
        const submittedUpcoming = course.id === '_103_1' && index === 0;
        const rowClass = state === 'graded' ? 'graded_item_row'
            : state === 'submitted' && !submittedUpcoming ? 'submitted_item_row' : 'upcoming_item_row';
        const history = state !== 'pending' && !submittedUpcoming && !manualZero;
        const name = esc(homeworkTitle(course, index));
        const title = history ? `<a onclick="mygrades.loadContentFrame('${esc(`${assignmentUrl(course.id, index)}&action=showHistory`)}'); return false;">${name}</a>` : name;
        const activity = draft ? '进行中' : state === 'graded' ? '已评分' : state === 'submitted' ? '已提交' : '尚未评分';
        const grade = state === 'graded' ? manualZero ? '0.00000' : '96.00000' : '-';
        const icon = draft ? '<img src="/images/ci/gradebook/in_progress.png" alt="进行中">'
            : state === 'submitted' ? '<img src="/images/ci/gradebook/needs_grading.png" alt="需要评分">' : '';
        return [`<div id="grade-${course.id}-${index}" class="sortable_item_row ${rowClass} row expanded"${due === null ? '' : ` duedate="${due}"`}><div class="cell gradable">${title}${due ? `<div class="activityType">到期日期: ${dueText(due)}</div>` : ''}<div class="itemCat">作业</div><div class="eval-links horizontal"></div></div><div class="cell activity timestamp"><span class="lastActivityDate"></span><span class="activityType">${activity}</span></div><div class="cell grade"><span class="grade">${grade}</span>${state === 'graded' ? '<span class="pointsPossible">/100</span>' : ''}</div><div class="cell gradeStatus">${icon}</div></div>`];
    }).join('');
    const calculated = '<div class="sortable_item_row calculatedRow row"><div class="cell gradable">总计</div><div class="cell grade"><span class="grade">96</span></div></div>';
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>我的成绩</title></head><body><h1 id="pageTitleText">我的成绩</h1><div id="grades_wrapper">${calculated}${rows}</div></body></html>`;
}

export const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1:4173');
    if (process.env.BB_PREVIEW_LOG_REQUESTS === '1') console.log(`${request.method} ${url.pathname}${url.search}`);
    const send = (status, body, type = 'text/html; charset=utf-8') => {
        response.writeHead(status, {
            'Content-Type': type,
            'Cache-Control': 'no-store',
            // Block external requests even if stale local preview storage contains a remote URL.
            'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'",
        });
        response.end(body);
    };
    try {
        if (url.pathname === '/') {
            response.writeHead(302, { Location: `${portalPath}${url.search}` });
            response.end();
        } else if (url.pathname === '/favicon.ico') {
            send(204, '');
        } else if (url.pathname === '/USTC-BB-Helper.user.js') {
            send(200, await readFile(scriptFile), 'text/javascript; charset=utf-8');
        } else if (url.pathname === portalPath) {
            send(200, portal(url.searchParams.has('baseline'), url.searchParams.get('compact') === '1', url.searchParams.has('many')));
        } else if (/^\/learn\/api\/public\/v2\/courses\/([^/]+)\/gradebook\/columns$/.test(url.pathname)) {
            const courseId = decodeURIComponent(RegExp.$1);
            const course = allCourses.find(item => item.id === courseId);
            if (!course) return send(404, JSON.stringify({ status: 404 }), 'application/json; charset=utf-8');
            const filterContentId = url.searchParams.get('contentId');
            const attemptsCycle = [0, 1, 2, 3, 0, 1];
            const results = (course.states || []).map((_state, index) => {
                const contentId = `${course.id}_hw${index + 1}`;
                const due = dueOf(course, index);
                return {
                    id: `${course.id}_col${index + 1}`,
                    name: homeworkTitle(course, index),
                    contentId,
                    score: { possible: 100 },
                    grading: {
                        type: 'Attempts',
                        ...(due ? { due: new Date(due).toISOString() } : {}),
                        attemptsAllowed: attemptsCycle[index % attemptsCycle.length],
                        scoringModel: index % 2 ? 'Highest' : 'Last',
                    },
                };
            }).filter(col => !filterContentId || col.contentId === filterContentId);
            send(200, JSON.stringify({ results }), 'application/json; charset=utf-8');
        } else {
            const course = allCourses.find(item => item.id === (url.searchParams.get('course_id') || url.searchParams.get('id')));
            if (!course) return send(404, 'Unknown fixture course');
            if (scenario === 'expired' && url.pathname !== assignmentPath) {
                return send(200, '<!doctype html><title>登录</title><form id="login" action="/webapps/login/">请先登录</form>');
            }
            if (url.pathname === launcherPath) {
                if (course.error) return send(503, 'Simulated course query error');
                send(200, course.states ? `<a href="${listUrl(course.id)}">作业区</a>` : '<p>此课程暂无作业区。</p>');
            } else if (url.pathname === listPath || url.pathname === listPath.replace('listContent', 'listContentEditable')) {
                send(200, homework(course, url.searchParams.has('baseline'), url.searchParams.get('content_id')));
            } else if (url.pathname === gradesPath) {
                if (process.env.BB_PREVIEW_GRADES_OFF === '1') return send(503, 'Simulated grade overview unavailable');
                if (Number(process.env.BB_PREVIEW_GRADES_SLOW_MS) > 0) await delay(Number(process.env.BB_PREVIEW_GRADES_SLOW_MS));
                send(200, grades(course));
            } else if (url.pathname === assignmentPath) {
                const index = course.states?.findIndex((_, i) => `${course.id}_hw${i + 1}` === url.searchParams.get('content_id')) ?? -1;
                if (index < 0) return send(404, 'Unknown fixture assignment');
                const state = course.states[index];
                if (state === 'error') return send(503, 'Simulated assignment query error');
                if (state !== 'pending' && Number(process.env.BB_PREVIEW_SLOW_MS) > 0) {
                    await delay(Number(process.env.BB_PREVIEW_SLOW_MS));
                }
                const title = state === 'pending' ? '上载作业' : '复查提交历史记录';
                const grade = state === 'graded' ? '<input id="aggregateGrade" value="96" aria-label="成绩"><span id="aggregateGrade_pointsPossible"> / 100</span>' : '';
                const due = dueOf(course, index);
                const dueLabel = due === 0 ? '' : '截止日期';
                const dueValue = due ? dueText(due) : 'Sunday, January 10, 2027 11:59 PM';
                const info = state === 'pending'
                    ? `<div id="metadata"><div class="metaWrapper clearfix">${dueLabel ? `<div class="metaSection"><div class="metaLabel">${dueLabel}</div><div class="metaField">${dueValue}</div></div>` : ''}<div class="metaSection"><div class="metaLabel">满分</div><div class="metaField">100</div></div></div></div>`
                    : `<div id="assignmentInfo">${dueLabel && `<h3>${dueLabel}</h3><p>${dueValue}</p>`}</div>`;
                send(200, shell(title, `<h1 id="pageTitleText">${title}</h1><section class="container"><h2>${esc(homeworkTitle(course, index))}</h2><p>这是本地模拟作业页面。</p>${info}${grade}<p><a href="${listUrl(course.id)}">返回作业区</a></p></section>`));
            } else if (/^\/learn\/api\/public\/v2\/courses\/([^/]+)\/gradebook\/columns$/.test(url.pathname)) {
            const courseId = decodeURIComponent(RegExp.$1);
            const course = allCourses.find(item => item.id === courseId);
            if (!course) return send(404, JSON.stringify({ status: 404 }), 'application/json; charset=utf-8');
            const filterContentId = url.searchParams.get('contentId');
            const attemptsCycle = [0, 1, 2, 3, 0, 1];
            const results = (course.states || []).map((_state, index) => {
                const contentId = `${course.id}_hw${index + 1}`;
                const due = dueOf(course, index);
                return {
                    id: `${course.id}_col${index + 1}`,
                    name: homeworkTitle(course, index),
                    contentId,
                    score: { possible: 100 },
                    grading: {
                        type: 'Attempts',
                        ...(due ? { due: new Date(due).toISOString() } : {}),
                        attemptsAllowed: attemptsCycle[index % attemptsCycle.length],
                        scoringModel: index % 2 ? 'Highest' : 'Last',
                    },
                };
            }).filter(col => !filterContentId || col.contentId === filterContentId);
            send(200, JSON.stringify({ results }), 'application/json; charset=utf-8');
        } else {
                send(404, 'Not found');
            }
        }
    } catch (error) {
        console.error(error);
        if (!response.headersSent) send(500, 'Preview fixture error');
        else response.end();
    }
});
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    const port = Number(process.env.BB_PREVIEW_PORT) || 4173;
    server.listen(port, '127.0.0.1', () => console.log(`BB Helper preview: http://127.0.0.1:${port}`));
}
