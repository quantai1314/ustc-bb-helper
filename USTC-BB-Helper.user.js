// ==UserScript==
// @name         USTC BB Helper
// @name:zh-CN   USTC BB 助手
// @license      gpl-3.0
// @namespace    ustc-bb-helper
// @version      1.8.0
// @description  Enhancements for USTC Blackboard: a two-week calendar and an agenda of unsubmitted homework sorted by due time, a course overview with the next deadline and a pending-work filter, remaining time and submission status for every assignment, filters and ignore controls, direct links from courses to homework, personalized color theme on all pages, auto login and off-campus authentication. Based on PRO's USTC Helper (GPL-3.0), no external dependencies.
// @description:zh-CN  为中科大 bb 网络教学平台增强：主页以两周日历和日程显示未提交的作业，按截止时间排列；课程概览突出最近截止的作业，可筛选待交课程；作业区显示每项作业的剩余时间和提交状态，支持筛选和忽略；点击课程直达作业区；主页个性化主题颜色全站生效；自动登录及校外认证。基于 PRO 的 USTC Helper (GPL-3.0) bb 模块修复而来，无任何外部依赖。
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
    // 只有主页带完整主题色，记下来供作业区使用。明度固定、饱和度设上限，保证各主题下文字都清楚。
    function applyColors(colors) {
        for (const name of ['link', 'tint']) {
            if (colors?.[name]) document.documentElement.style.setProperty('--ustc-bb-' + name, colors[name]);
        }
    }

    // 用 oklab 按比例收缩 a、b。oklch 会把灰蓝这类低饱和颜色的色相当作缺失，结果偏粉。
    const tone = (color, light, chroma) => {
        const scale = `min(1, ${chroma} / hypot(a, b))`;
        return `oklab(from ${color} ${light} calc(a * ${scale}) calc(b * ${scale}))`;
    };
    // 容器查询条件不能使用 CSS 自定义属性。
    const breakpoint = { narrow: '320px', fortnight: '448px', medium: '480px', large: '640px' };
    const css = document.createElement('style');
    css.textContent = `
        :root {
            /* Fluent 2 Web 子集与 BB 组件尺寸，见 DESIGN.md。 */
            --ub-space-2: 2px; --ub-space-4: 4px; --ub-space-6: 6px; --ub-space-8: 8px;
            --ub-space-12: 12px; --ub-space-16: 16px; --ub-space-20: 20px; --ub-space-24: 24px;
            --ub-space-40: 40px;
            --ub-weight-regular: 400; --ub-weight-strong: 600; --ub-weight-bold: 700;
            --ub-font-caption: 12px; --ub-line-caption: 16px;
            --ub-font-body: 14px; --ub-line-body: 20px;
            --ub-font-subtitle: 16px; --ub-line-subtitle: 22px;
            --ub-font-title: 20px; --ub-line-title: 26px;
            --ub-radius-small: 2px; --ub-radius-control: 4px; --ub-radius-card: 8px;
            --ub-stroke: 1px; --ub-stroke-strong: 2px;
            --ub-icon: 16px; --ub-file-icon: 32px; --ub-chevron: 6px;
            --ub-control: 32px; --ub-action: 44px; --ub-row: 40px; --ub-course-row: 48px;
            --ub-day: 80px; --ub-day-compact: 68px; --ub-marker: 16px; --ub-marker-height: 4px;
            --ub-date: 64px; --ub-digits: 2ch; --ub-badge: 80px;
            --ub-card: 136px; --ub-card-compact: 124px; --ub-scene-max: 392px; --ub-scene-height: 84px;
            --ub-scene-width: 72%; --ub-scene-compact: 78%; --ub-scene-narrow: 84%;
            --ub-next-width: 60%; --ub-next-compact: 68%; --ub-next-course: 65%;
            --ub-page-max: 980px; --ub-state-width: 176px;
            --ub-inverse: #fff; --ub-success: #26725a; --ub-warning: #83521e;
            --ub-soon-bg: #fce9e8; --ub-near-bg: #fff0da; --ub-muted-bg: #f1f2f4; --ub-muted: #565d67;
            --ub-bar-soon: #d45250; --ub-bar-near: #d58931; --ub-bar-today: #ff7b6b;
            --ub-card-edge: #2238580a;
            --ub-ink: #2c3850; --ub-sub: #4d5a72; --ub-bar: #4b5a79;
            --ub-line: #dce2e9; --ub-wash: #f3f6fa; --ub-fill: #d8dfea;
            --ub-urgent: #a32426; --ub-soon: #a22428; --ub-near: #8e420c;
            --ub-num: Bahnschrift, "DIN Alternate", "Avenir Next", "Segoe UI", sans-serif;
            --ub-text: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
        }
        @supports (color: ${tone('red', .5, .1)}) {
            :root {
                --ub-link: var(--ustc-bb-link, #00748b);
                --ub-tint: var(--ustc-bb-tint, var(--ub-link));
                --ub-ink: ${tone('var(--ub-link)', .34, .05)};
                --ub-sub: ${tone('var(--ub-link)', .46, .04)};
                --ub-bar: ${tone('var(--ub-link)', .48, .1)};
                --ub-line: ${tone('var(--ub-tint)', .91, .015)};
                --ub-wash: ${tone('var(--ub-tint)', .972, .008)};
                --ub-fill: ${tone('var(--ub-tint)', .9, .03)};
            }
        }
        .ustc-bb, .ustc-bb-state, .ustc-bb-ignore, .ustc-bb-empty {
            box-sizing: border-box; color: var(--ub-ink);
            font: var(--ub-font-body)/var(--ub-line-body) var(--ub-text); text-align: left; text-shadow: none;
        }
        .ustc-bb { container-type: inline-size; }
        /* 门户悬停会从米灰切换到白色，分隔线随底色混合。 */
        @supports (color: color-mix(in srgb, black, transparent)) {
            .ustc-bb[data-view] { --ub-line: color-mix(in srgb, var(--ub-ink) 18%, transparent); }
        }
        .ustc-bb *, .ustc-bb *::before { box-sizing: border-box; }
        .ustc-bb [hidden], .ustc-bb[hidden], .ustc-bb-empty[hidden], .ustc-bb-assignment[hidden] { display: none !important; }
        .ustc-bb ul { list-style: none; margin: 0; padding: 0; }
        .ustc-bb a { color: var(--ub-ink); text-decoration: none; }
        .ustc-bb a:hover { text-decoration: underline; text-underline-offset: var(--ub-space-4); }
        .ustc-bb button, .ustc-bb-state button, .ustc-bb-ignore {
            appearance: none; min-width: 0; margin: 0; padding: 0; border: 0; border-radius: var(--ub-radius-control);
            background: none; box-shadow: none; color: inherit; font: inherit; text-shadow: none; cursor: pointer;
        }
        /* 保留选中状态，键盘焦点另用描边。 */
        :is(.ustc-bb, .ustc-bb-assignment) :is(a, button, summary):focus {
            outline: none !important;
        }
        :is(.ustc-bb, .ustc-bb-assignment) :is(a, button, summary):focus-visible {
            outline: var(--ub-stroke-strong) solid var(--ub-bar) !important; outline-offset: var(--ub-space-2);
        }
        .ustc-bb-num { font-family: var(--ub-num); font-variant-numeric: tabular-nums; }
        .ustc-bb-sr { position: absolute; width: var(--ub-stroke); height: var(--ub-stroke); overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
        .ustc-bb .ustc-bb-link, .ustc-bb-state .ustc-bb-link { color: var(--ub-ink); text-decoration: underline; text-underline-offset: var(--ub-space-4); }

        .ustc-bb-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--ub-space-4) var(--ub-space-12); margin-bottom: var(--ub-space-12); }
        .ustc-bb .ustc-bb-heading { margin: 0; padding: 0; color: var(--ub-ink); font-size: var(--ub-font-title); font-weight: var(--ub-weight-bold); line-height: var(--ub-line-title); }
        .ustc-bb-sync { display: inline-flex; align-items: center; gap: var(--ub-space-6); color: var(--ub-sub); }
        .ustc-bb .ustc-bb-refresh { display: grid; place-items: center; flex: none; width: var(--ub-control); height: var(--ub-control); }
        .ustc-bb .ustc-bb-refresh:hover { background: var(--ub-wash); }
        .ustc-bb .ustc-bb-refresh[aria-disabled="true"] { background: none; cursor: default; }
        .ustc-bb-refresh svg { width: var(--ub-icon); height: var(--ub-icon); fill: none; stroke: currentColor; stroke-width: 1.5; }
        .ustc-bb-refresh[aria-disabled="true"] svg { animation: ustc-bb-turn 1.1s linear infinite; }
        @keyframes ustc-bb-turn { to { transform: rotate(1turn); } }
        .ustc-bb .ustc-bb-note { margin: 0 0 var(--ub-space-12); color: var(--ub-sub); }

        /* 主页：两周日历尺 */
        .ustc-bb-ruler { display: grid; grid-template-columns: repeat(14, minmax(0, 1fr)); border-radius: var(--ub-radius-control); background: var(--ub-wash); }
        .ustc-bb-ruler > li { display: flex; }
        .ustc-bb-ruler > .ustc-bb-monday { box-shadow: inset var(--ub-stroke) 0 var(--ub-fill); }
        .ustc-bb .ustc-bb-day {
            flex: 1; display: flex; flex-direction: column; align-items: center; min-height: var(--ub-day); padding: var(--ub-space-8) 0;
            color: var(--ub-sub); font-size: var(--ub-font-caption); line-height: var(--ub-line-caption); cursor: default;
        }
        .ustc-bb-day .ustc-bb-num { font-size: var(--ub-font-title); line-height: var(--ub-line-title); }
        .ustc-bb .ustc-bb-day.ustc-bb-has { color: var(--ub-ink); cursor: pointer; }
        .ustc-bb-has .ustc-bb-num { font-weight: var(--ub-weight-bold); }
        .ustc-bb .ustc-bb-has:hover, .ustc-bb .ustc-bb-lit { background: var(--ub-fill); }
        .ustc-bb-bars { display: grid; gap: var(--ub-space-2); margin-top: auto; }
        .ustc-bb-bars i { width: var(--ub-marker); height: var(--ub-marker-height); background: var(--ub-bar); border-radius: var(--ub-radius-small); }
        .ustc-bb-bars .ustc-bb-due-1 { background: var(--ub-urgent); }
        .ustc-bb-bars .ustc-bb-due-3 { background: var(--ub-bar-soon); }
        .ustc-bb-bars .ustc-bb-due-5 { background: var(--ub-bar-near); }
        .ustc-bb .ustc-bb-today, .ustc-bb .ustc-bb-today.ustc-bb-has, .ustc-bb .ustc-bb-today:hover { border-radius: var(--ub-radius-control); background: var(--ub-ink); color: var(--ub-inverse); }
        .ustc-bb-today .ustc-bb-bars .ustc-bb-due-1 { background: var(--ub-bar-today); }
        .ustc-bb .ustc-bb-day[aria-pressed="true"] { box-shadow: inset 0 0 0 var(--ub-stroke-strong) var(--ub-ink) !important; }
        .ustc-bb .ustc-bb-today[aria-pressed="true"] { box-shadow: inset 0 0 0 var(--ub-stroke-strong) var(--ub-ink), inset 0 0 0 calc(2 * var(--ub-stroke-strong)) var(--ub-inverse) !important; }

        /* 日程与课程共用更新状态和刷新按钮。 */
        .ustc-bb .ustc-bb-portal-head { border-bottom: var(--ub-stroke) solid var(--ub-line); margin-bottom: var(--ub-space-12); }
        .ustc-bb-view-switch { display: flex; gap: var(--ub-space-24); }
        .ustc-bb .ustc-bb-view-switch button { min-height: var(--ub-action); padding: var(--ub-space-8) 0; margin-bottom: calc(-1 * var(--ub-stroke)); border-bottom: var(--ub-stroke-strong) solid transparent; border-radius: 0; color: var(--ub-sub); font-size: var(--ub-font-body); }
        .ustc-bb .ustc-bb-view-switch button:hover { color: var(--ub-ink); }
        .ustc-bb .ustc-bb-view-switch button[aria-pressed="true"] { color: var(--ub-ink); border-color: var(--ub-bar); font-weight: var(--ub-weight-bold); }
        .ustc-bb-portal-head .ustc-bb-sync { margin-left: auto; font-size: var(--ub-font-caption); line-height: var(--ub-line-caption); }
        .ustc-bb .ustc-bb-view-agenda .ustc-bb-heading { margin-bottom: var(--ub-space-8); }

        /* 日程按日期分组。只有倒计时着色，具体截止时刻保持次要文字颜色。 */
        .ustc-bb .ustc-bb-only { display: flex; flex-wrap: wrap; gap: 0 var(--ub-space-12); margin: var(--ub-space-8) 0 0; color: var(--ub-sub); }
        .ustc-bb .ustc-bb-agenda { margin-top: var(--ub-space-4); }
        .ustc-bb-agenda > li { display: grid; grid-template-columns: var(--ub-date) minmax(0, 1fr) auto; gap: 0 var(--ub-space-12); align-items: start; padding: var(--ub-space-8) 0; }
        .ustc-bb-agenda > li + .ustc-bb-first { border-top: var(--ub-stroke) solid var(--ub-line); }
        .ustc-bb-date { display: flex; align-items: baseline; gap: var(--ub-space-4); color: var(--ub-sub); line-height: var(--ub-line-subtitle); white-space: nowrap; }
        .ustc-bb-date .ustc-bb-num { min-width: var(--ub-digits); color: var(--ub-ink); font-size: var(--ub-font-title); font-weight: var(--ub-weight-bold); line-height: 1; text-align: right; }
        .ustc-bb-fold .ustc-bb-date .ustc-bb-num { min-width: 0; font-size: var(--ub-font-subtitle); line-height: var(--ub-line-subtitle); text-align: left; }
        .ustc-bb-task { color: var(--ub-sub); overflow-wrap: anywhere; }
        .ustc-bb-task a { display: block; font-size: var(--ub-font-subtitle); font-weight: var(--ub-weight-bold); line-height: var(--ub-line-subtitle); }
        .ustc-bb-left { display: grid; justify-items: end; row-gap: var(--ub-space-4); color: var(--ub-sub); font-size: var(--ub-font-caption); line-height: var(--ub-line-caption); text-align: right; }
        .ustc-bb-left strong { min-width: var(--ub-badge); text-align: center; font-size: var(--ub-font-body); line-height: var(--ub-line-body); white-space: nowrap; }
        .ustc-bb-left strong .ustc-bb-num { font-size: var(--ub-font-subtitle); line-height: 1; }

        /* 主页和作业区使用同一套颜色。未设期限与未知时间分别处理。 */
        .ustc-bb-agenda [data-due="due-1"], .ustc-bb-state[data-tone="due-1"] { --ub-chip-bg: var(--ub-urgent); --ub-chip-fg: var(--ub-inverse); }
        .ustc-bb-agenda [data-due="due-3"], .ustc-bb-state[data-tone="due-3"] { --ub-chip-bg: var(--ub-soon-bg); --ub-chip-fg: var(--ub-soon); }
        .ustc-bb-agenda [data-due="due-5"], .ustc-bb-state[data-tone="due-5"] { --ub-chip-bg: var(--ub-near-bg); --ub-chip-fg: var(--ub-near); }
        .ustc-bb-agenda [data-due="due-far"], .ustc-bb-state[data-tone="due-far"] { --ub-chip-bg: var(--ub-wash); --ub-chip-fg: var(--ub-sub); }
        .ustc-bb-agenda [data-due="due-unset"], .ustc-bb-state[data-tone="due-unset"] { --ub-chip-bg: var(--ub-muted-bg); --ub-chip-fg: var(--ub-muted); }
        .ustc-bb-agenda [data-due] .ustc-bb-left strong, .ustc-bb-state[data-tone^="due-"] strong {
            display: inline-block; width: fit-content; padding: var(--ub-space-2) var(--ub-space-8); border-radius: var(--ub-radius-small);
            background: var(--ub-chip-bg); color: var(--ub-chip-fg); line-height: var(--ub-line-body); font-weight: var(--ub-weight-strong);
        }
        .ustc-bb .ustc-bb-clear { margin: 0; padding: var(--ub-space-20) 0 var(--ub-space-16); color: var(--ub-sub); }

        .ustc-bb-fold { border-top: var(--ub-stroke) solid var(--ub-line); }
        .ustc-bb-fold summary { display: flex; min-height: var(--ub-row); align-items: center; gap: var(--ub-space-8); padding: var(--ub-space-8) 0; color: var(--ub-sub); cursor: pointer; list-style: none; }
        .ustc-bb-fold summary::-webkit-details-marker { display: none; }
        .ustc-bb-fold summary::before { content: ""; width: var(--ub-chevron); height: var(--ub-chevron); flex: none; border: solid currentColor; border-width: 0 var(--ub-stroke-strong) var(--ub-stroke-strong) 0; transform: rotate(-45deg); transition: transform .15s; }
        .ustc-bb-fold[open] > summary::before { transform: rotate(45deg); }
        .ustc-bb-fold summary:hover { color: var(--ub-ink); }
        .ustc-bb .ustc-bb-fold .ustc-bb-agenda { margin: 0 0 var(--ub-space-8); }

        /* 课程视图直接使用 BB 课程行，保留原链接、教师提示和重试操作。 */
        .ustc-bb .ustc-bb-focus {
            --paper: #f0f5fa; --sky: #a4c8ed; --mist: #c6def1; --lake: #83b1d6; --far: #bdd2e4;
            --mid: #90b3d0; --deep: #5b88ae; --pine: #39698a; --near: #244969;
            position: relative; isolation: isolate; display: grid; align-items: center; overflow: hidden;
            min-height: var(--ub-card); margin: 0; padding: var(--ub-space-20) var(--ub-space-24); border-radius: var(--ub-radius-card);
            background: var(--paper); box-shadow: inset 0 0 0 var(--ub-stroke) var(--ub-card-edge);
        }
        @supports (color: ${tone('red', .5, .1)}) {
            .ustc-bb .ustc-bb-focus {
                --paper: ${tone('var(--ub-link)', .97, .009)};
                --sky: color-mix(in srgb, #a4c8ed, ${tone('var(--ub-link)', .82, .08)});
                --mist: color-mix(in srgb, #c6def1, ${tone('var(--ub-link)', .89, .04)});
                --lake: color-mix(in srgb, #83b1d6, ${tone('var(--ub-link)', .74, .09)});
                --far: color-mix(in srgb, #bdd2e4, ${tone('var(--ub-link)', .85, .04)});
                --mid: color-mix(in srgb, #90b3d0, ${tone('var(--ub-link)', .73, .07)});
                --deep: color-mix(in srgb, #5b88ae, ${tone('var(--ub-link)', .60, .08)});
                --pine: color-mix(in srgb, #39698a, ${tone('var(--ub-link)', .49, .07)});
                --near: color-mix(in srgb, #244969, ${tone('var(--ub-link)', .39, .065)});
            }
        }
        .ustc-bb-horizon { position: absolute; inset: 0 0 0 auto; width: min(var(--ub-scene-width),var(--ub-scene-max)); height: 100%; z-index: -1; pointer-events: none; mask-image: linear-gradient(to right,transparent,#000 24%); }
        .ustc-bb .ustc-bb-focus .ustc-bb-next { display: flex; flex-direction: column; gap: var(--ub-space-4); width: var(--ub-next-width); min-width: 0; text-decoration: none; color: var(--ub-ink); }
        .ustc-bb-next .ustc-bb-next-time { display: flex; align-items: center; gap: var(--ub-space-6); font-size: var(--ub-font-caption); line-height: var(--ub-line-caption); font-weight: var(--ub-weight-strong); color: var(--ub-sub); }
        .ustc-bb svg.ustc-bb-icon { flex: none; width: var(--ub-icon); height: var(--ub-icon); }
        .ustc-bb-next .ustc-bb-next-title { display: flex; align-items: center; gap: var(--ub-space-8); min-width: 0; font-size: var(--ub-font-title); color: inherit; line-height: var(--ub-line-title); }
        .ustc-bb-next-title > span { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
        .ustc-bb-next-title svg { flex: none; opacity: .65; }
        .ustc-bb-next:not([href]) svg { display: none; }
        .ustc-bb-next .ustc-bb-next-course { font-size: var(--ub-font-body); color: var(--ub-sub); text-overflow: ellipsis; overflow: hidden; white-space: nowrap; }
        .ustc-bb-next[href]:hover .ustc-bb-next-title { text-decoration: underline; text-underline-offset: var(--ub-space-4); text-decoration-thickness: var(--ub-stroke); }
        .ustc-bb .ustc-bb-summary-note { display: flex; gap: var(--ub-space-6); align-items: center; font-size: var(--ub-font-caption); line-height: var(--ub-line-caption); color: var(--ub-warning); margin: var(--ub-space-8) 0 0; }
        .ustc-bb .ustc-bb-summary-note svg { flex: none; }
        .ustc-bb .ustc-bb-index-title { display: flex; align-items: center; gap: var(--ub-space-6) var(--ub-space-12); flex-wrap: wrap; margin: var(--ub-space-16) 0 var(--ub-space-4); padding-bottom: var(--ub-space-8); border-bottom: var(--ub-stroke) solid var(--ub-line); }
        .ustc-bb .ustc-bb-index-title h3 { font: var(--ub-weight-bold) var(--ub-font-subtitle)/var(--ub-line-subtitle) var(--ub-text); color: var(--ub-ink); padding: 0; margin: 0; }
        .ustc-bb .ustc-bb-totals { font-size: var(--ub-font-caption); line-height: var(--ub-line-caption); color: var(--ub-sub); }
        .ustc-bb .ustc-bb-index-title button { min-height: var(--ub-control); margin-left: auto; display: flex; align-items: center; gap: var(--ub-space-4); font: var(--ub-weight-strong) var(--ub-font-caption)/var(--ub-line-caption) var(--ub-text); color: var(--ub-sub); padding: var(--ub-space-4) var(--ub-space-8); border-radius: var(--ub-radius-control); background: var(--ub-wash); }
        .ustc-bb .ustc-bb-index-title button:is(:hover, :focus-visible) { background: var(--ub-fill); }
        .ustc-bb .ustc-bb-index-title button[aria-pressed=true] { background: var(--ub-ink); color: var(--ub-inverse); }
        .ustc-bb .ustc-bb-today:focus-visible, .ustc-bb .ustc-bb-index-title button[aria-pressed=true]:focus-visible { background: var(--ub-bar); }
        .ustc-bb[data-view="agenda"] :is(.ustc-bb-index-title,.ustc-bb-when), .ustc-bb[data-view="courses"][data-todo="true"] ul.ustc-bb-courses > li.ustc-bb-course:not(.ustc-bb-open) { display: none; }
        @container (width < ${breakpoint.medium}) {
            .ustc-bb .ustc-bb-focus { padding: var(--ub-space-16); min-height: var(--ub-card-compact); }
            .ustc-bb .ustc-bb-horizon { width: var(--ub-scene-compact); }
            .ustc-bb .ustc-bb-focus .ustc-bb-next { width: var(--ub-next-compact); }
            .ustc-bb-next .ustc-bb-next-title { font-size: var(--ub-font-subtitle); line-height: var(--ub-line-subtitle); gap: var(--ub-space-4); }
            .ustc-bb .ustc-bb-index-title { display: grid; grid-template-columns: 1fr auto; gap: var(--ub-space-4); }
            .ustc-bb .ustc-bb-totals { grid-area: 2/1/3/3; }
            .ustc-bb .ustc-bb-index-title button { grid-area: 1/2; }
        }
        @container (width < ${breakpoint.narrow}) {
            .ustc-bb .ustc-bb-focus { padding: var(--ub-space-12) var(--ub-space-12) var(--ub-space-40); }
            .ustc-bb .ustc-bb-focus .ustc-bb-horizon {
                height: var(--ub-scene-height); top: auto; width: var(--ub-scene-narrow);
                mask-image: linear-gradient(to bottom,transparent,#000 35%),linear-gradient(to right,transparent 8%,#000 55%);
                mask-composite: intersect;
            }
            .ustc-bb .ustc-bb-focus .ustc-bb-next { width: 100%; }
            .ustc-bb-focus .ustc-bb-next-course { width: var(--ub-next-course); }
            .ustc-bb-next .ustc-bb-next-time { gap: var(--ub-space-4); }
        }

        /* 主页：课程列表，沿用 BB 自己的行和链接 */
        .ustc-bb .ustc-bb-courses-title { margin: var(--ub-space-20) 0 var(--ub-space-4); padding: 0; color: var(--ub-ink); font-size: var(--ub-font-subtitle); line-height: var(--ub-line-subtitle); font-weight: var(--ub-weight-bold); }
        .ustc-bb .ustc-bb-courses { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--ub-space-24); margin: 0; padding: 0; }
        /* BB 用 .portlet .portletList-img > li:first-child 和 .portlet .courseListing li > a 设样式，这里的优先级要更高 */
        .ustc-bb ul.ustc-bb-courses > li.ustc-bb-course {
            display: flex; align-items: baseline; justify-content: space-between; gap: var(--ub-space-12);
            min-height: var(--ub-row); margin: 0; padding: var(--ub-space-8) 0; border: 0; border-top: var(--ub-stroke) solid var(--ub-line);
            background: none; font-size: var(--ub-font-body); line-height: var(--ub-line-body); list-style: none;
        }
        .ustc-bb ul.ustc-bb-courses > .ustc-bb-course a { min-width: 0; font-weight: var(--ub-weight-regular); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ustc-bb-course a small { display: block; color: var(--ub-sub); font-size: var(--ub-font-caption); line-height: var(--ub-line-caption); font-weight: var(--ub-weight-regular); }
        .ustc-bb-course-state { flex: none; color: var(--ub-sub); text-align: right; }
        .ustc-bb-course-state small { display: block; font-size: var(--ub-font-caption); line-height: var(--ub-line-caption); }
        .ustc-bb-course-state .ustc-bb-link { margin-left: var(--ub-space-8); }
        .ustc-bb ul.ustc-bb-courses > .ustc-bb-open a { font-weight: var(--ub-weight-bold); }
        .ustc-bb-open .ustc-bb-course-state { color: var(--ub-ink); }
        .ustc-bb-open .ustc-bb-num { font-size: var(--ub-font-subtitle); font-weight: var(--ub-weight-bold); line-height: 1; }
        .ustc-bb .ustc-bb-fold ul.ustc-bb-courses > li.ustc-bb-course { min-height: 0; padding: var(--ub-space-4) 0; border-top: 0; }

        .ustc-bb[data-view="courses"] .ustc-bb-courses-title { display: none; }
        .ustc-bb[data-view="courses"] .ustc-bb-courses { grid-template-columns: minmax(0, 1fr); }
        .ustc-bb[data-view="agenda"] .ustc-bb-overview-only { display: none; }
        .ustc-bb[data-view="courses"] ul.ustc-bb-courses > li.ustc-bb-course {
            display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--ub-space-4) var(--ub-space-8);
            min-height: var(--ub-course-row); border: 0; border-bottom: var(--ub-stroke) solid var(--ub-line);
        }
        .ustc-bb[data-view="courses"] ul.ustc-bb-courses > li.ustc-bb-course.ustc-bb-open {
            grid-template-columns: minmax(0, 1fr) auto minmax(var(--ub-badge), auto); column-gap: var(--ub-space-12);
        }
        .ustc-bb[data-view="courses"] ul.ustc-bb-courses > li.ustc-bb-course:hover { background: var(--ub-wash); }
        .ustc-bb[data-view="courses"] ul.ustc-bb-courses > li.ustc-bb-course a {
            grid-area: 1/1; white-space: normal; overflow-wrap: anywhere; line-height: var(--ub-line-body);
        }
        .ustc-bb[data-view="courses"] .ustc-bb-course-name {
            display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
        }
        .ustc-bb[data-view="courses"] .ustc-bb-code { margin-top: var(--ub-space-2); font-variant-numeric: tabular-nums; }
        .ustc-bb[data-view="courses"] .ustc-bb-course-state { grid-area: 1/2; display: grid; justify-items: end; gap: var(--ub-space-2); }
        .ustc-bb[data-view="courses"] .ustc-bb-open .ustc-bb-course-state { display: contents; }
        .ustc-bb[data-view="courses"] .ustc-bb-course:not(.ustc-bb-open) .ustc-bb-course-note { text-align: right; }
        .ustc-bb[data-view="courses"] .ustc-bb-when { grid-area: 1/2; color: var(--ub-sub); font-size: var(--ub-font-caption); line-height: var(--ub-line-caption); white-space: nowrap; font-variant-numeric: tabular-nums; justify-self: end; }
        .ustc-bb[data-view="courses"] .ustc-bb-when[data-tone="today"] { color: var(--ub-urgent); font-weight: var(--ub-weight-strong); }
        .ustc-bb[data-view="courses"] .ustc-bb-when[data-tone="late"] { color: var(--ub-near); }
        .ustc-bb[data-view="courses"] .ustc-bb-course-result { white-space: nowrap; font-size: var(--ub-font-caption); line-height: var(--ub-line-caption); justify-self: end; }
        .ustc-bb[data-view="courses"] .ustc-bb-open .ustc-bb-course-result { grid-area: 1/3; color: var(--ub-ink); min-width: var(--ub-badge); padding: var(--ub-space-4) var(--ub-space-8); text-align: center; border-radius: var(--ub-radius-small); background: var(--ub-wash); font-weight: var(--ub-weight-strong); }
        .ustc-bb[data-view="courses"] .ustc-bb-course[data-status="done"] .ustc-bb-course-result { color: var(--ub-success); }
        .ustc-bb[data-view="courses"] .ustc-bb-course[data-status="done"] .ustc-bb-course-result::before { content: ""; display: inline-block; width: var(--ub-space-8); height: var(--ub-space-4); transform: translateY(calc(-1 * var(--ub-space-4))) rotate(-45deg); border: solid currentColor; border-width: 0 0 var(--ub-stroke-strong) var(--ub-stroke-strong); margin-right: var(--ub-space-6); }
        .ustc-bb[data-view="courses"] .ustc-bb-course[data-status="error"] .ustc-bb-course-result { color: var(--ub-near); }
        @container (width < ${breakpoint.medium}) {
            .ustc-bb[data-view="courses"] ul.ustc-bb-courses > li.ustc-bb-course.ustc-bb-open { grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--ub-space-6); }
            .ustc-bb[data-view="courses"] .ustc-bb-open .ustc-bb-course-result { grid-area: 1/2; }
            .ustc-bb[data-view="courses"] .ustc-bb-when { grid-area: 2/1/3/-1; justify-self: start; white-space: normal; }
        }
        .ustc-bb-course-note { text-align: left; grid-column: 1 / -1; font-size: var(--ub-font-caption); line-height: var(--ub-line-caption); color: var(--ub-sub); }
        .ustc-bb-course-note .ustc-bb-link { margin-left: var(--ub-space-8); }
        .ustc-bb-course-note .ustc-bb-link:first-child { margin-left: 0; }
        .ustc-bb[data-view="agenda"] .ustc-bb-course-note { text-align: right; }
        .ustc-bb[data-view="agenda"] .ustc-bb-course-ignored { display: none; }
        .ustc-bb[data-view="courses"] > .ustc-bb-fold { display: none; }

        /* 桌面分屏下，每格仍能容纳 32px 时保留两周单行。 */
        @container (width < ${breakpoint.fortnight}) {
            .ustc-bb-ruler { grid-template-columns: repeat(7, minmax(0, 1fr)); }
            .ustc-bb-ruler > .ustc-bb-monday { box-shadow: none; }
            .ustc-bb .ustc-bb-day { min-height: var(--ub-day-compact); }
            .ustc-bb-agenda > li { grid-template-columns: var(--ub-date) minmax(0, 1fr); gap: var(--ub-space-4) var(--ub-space-8); }
            .ustc-bb-agenda .ustc-bb-left { grid-column: 2; display: flex; flex-wrap: wrap; align-items: center; gap: var(--ub-space-2) var(--ub-space-8); text-align: left; }
            .ustc-bb-left strong { min-width: 0; }
        }
        @container (width < ${breakpoint.medium}) {
            .ustc-bb .ustc-bb-courses { grid-template-columns: minmax(0, 1fr); }
        }

        /* 作业区：在 BB 原有的行上排版，不重建列表 */
        .ustc-bb-page { max-width: var(--ub-page-max); }
        .ustc-bb-tabs { display: flex; flex-wrap: wrap; gap: 0 var(--ub-space-24); border-bottom: var(--ub-stroke) solid var(--ub-line); }
        .ustc-bb .ustc-bb-tabs button { min-height: var(--ub-action); margin-bottom: calc(-1 * var(--ub-stroke)); padding: var(--ub-space-8) 0; border-bottom: var(--ub-stroke-strong) solid transparent; border-radius: 0; color: var(--ub-sub); }
        .ustc-bb-tabs .ustc-bb-num { margin-left: var(--ub-space-4); font-size: var(--ub-font-subtitle); font-weight: var(--ub-weight-bold); }
        .ustc-bb .ustc-bb-tabs button:hover { color: var(--ub-ink); }
        .ustc-bb .ustc-bb-tabs button[aria-pressed="true"] { border-bottom-color: var(--ub-ink); color: var(--ub-ink); font-weight: var(--ub-weight-bold); }
        .ustc-bb-list { container-type: inline-size; max-width: var(--ub-page-max); margin: 0 !important; padding: 0 !important; list-style: none; }
        .ustc-bb-list > .ustc-bb-row, .ustc-bb-list > .ustc-bb-row:hover {
            display: grid; grid-template-columns: var(--ub-file-icon) minmax(0, 1fr) var(--ub-state-width) var(--ub-action); grid-template-rows: auto 1fr; gap: 0 var(--ub-space-16);
            min-height: 0; margin: 0; padding: var(--ub-space-16) 0; border: 0; border-bottom: var(--ub-stroke) solid var(--ub-line);
            background: none; box-shadow: none;
        }
        .ustc-bb-list > .ustc-bb-row:first-child { border-top: 0; }
        .ustc-bb-list > .ustc-bb-row::before, .ustc-bb-list > .ustc-bb-row::after { display: none; }
        .ustc-bb-list > .ustc-bb-row > * { grid-column: 2 / -1; }
        .ustc-bb-list > .ustc-bb-assignment > * { grid-column: 2; }
        .ustc-bb-list > .ustc-bb-row > .item_icon { position: static; float: none; grid-area: 1 / 1 / span 2; width: var(--ub-file-icon); height: var(--ub-file-icon); margin: 0; }
        .ustc-bb-list > .ustc-bb-row > .item { min-width: 0; margin: 0; padding: 0; font-size: var(--ub-font-subtitle); cursor: auto; }
        .ustc-bb-list > .ustc-bb-row > .item h3 { float: none; margin: 0; padding: 0; font: var(--ub-weight-bold) var(--ub-font-subtitle)/var(--ub-line-subtitle) var(--ub-text); overflow-wrap: anywhere; }
        .ustc-bb-list > .ustc-bb-row > .item h3 a { color: var(--ub-ink); }
        /* 说明里的宽表格和代码块在行内横向滚动，不撑宽页面。 */
        .ustc-bb-list > .ustc-bb-row > .details { min-width: 0; margin: var(--ub-space-4) 0 0; padding: 0; overflow: auto hidden !important; }
        .ustc-bb-list > .ustc-bb-row > .ustc-bb-state { grid-area: 1 / 3 / span 2; }
        .ustc-bb-list > .ustc-bb-row > .ustc-bb-ignore { grid-area: 1 / 4 / span 2; align-self: start; }
        .ustc-bb-state { color: var(--ub-sub); }
        .ustc-bb-state strong { display: block; color: var(--ub-ink); font-size: var(--ub-font-body); font-weight: var(--ub-weight-bold); line-height: var(--ub-line-subtitle); }
        .ustc-bb-state strong .ustc-bb-num { font-size: var(--ub-font-title); line-height: 1; }
        .ustc-bb-state[data-tone^="due-"] strong { margin-bottom: var(--ub-space-4); line-height: var(--ub-line-subtitle); }
        .ustc-bb-state[data-tone="done"] strong, [data-tone="done"] > .ustc-bb-state strong { color: var(--ub-sub); font-weight: var(--ub-weight-regular); }
        .ustc-bb-state[data-tone="score"] strong { font-weight: var(--ub-weight-regular); }
        .ustc-bb-state[data-tone="score"] strong .ustc-bb-num { font-weight: var(--ub-weight-bold); }
        .ustc-bb-ignore { min-height: var(--ub-control); min-width: var(--ub-action); color: var(--ub-sub); }
        .ustc-bb-ignore:hover:not(:disabled) { color: var(--ub-ink); text-decoration: underline; text-underline-offset: var(--ub-space-4); }
        .ustc-bb-ignore:disabled { opacity: .55; cursor: default; }
        .ustc-bb-ignored > .details { display: none; }
        .ustc-bb-list > .ustc-bb-ignored > .item h3, .ustc-bb-list > .ustc-bb-ignored > .item h3 a { color: var(--ub-sub); font-weight: var(--ub-weight-regular); }
        /* 编辑版页面的行结构不同，状态放在标题下方。 */
        .ustc-bb-inline { clear: both; display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--ub-space-16); padding: var(--ub-space-2) 0 var(--ub-space-6); }
        .ustc-bb-inline .ustc-bb-state { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--ub-space-12); }
        .ustc-bb-empty { max-width: var(--ub-page-max); margin: 0; padding: var(--ub-space-20) 0; color: var(--ub-sub); }
        @container (width < ${breakpoint.large}) {
            .ustc-bb-list > .ustc-bb-row, .ustc-bb-list > .ustc-bb-row:hover { grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: none; }
            .ustc-bb-list > .ustc-bb-row > *, .ustc-bb-list > .ustc-bb-assignment > * { grid-column: 1 / -1; }
            .ustc-bb-list > .ustc-bb-row > .item_icon { display: none; }
            .ustc-bb-list > .ustc-bb-row > .ustc-bb-state { grid-area: auto / 1; margin-top: var(--ub-space-8); }
            .ustc-bb-list > .ustc-bb-row > .ustc-bb-ignore { grid-area: auto / 2; align-self: end; }
        }
        @container (width < ${breakpoint.medium}) {
            .ustc-bb-tabs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; }
            .ustc-bb .ustc-bb-tabs button { overflow-wrap: anywhere; }
        }
        @container (width < ${breakpoint.narrow}) {
            .ustc-bb-tabs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        }
        /* 仅重排已插入提交次数的元数据，避免窄表格逐字断行。 */
        #metadata:has(.ustc-bb-attempts) { container: ub-metadata / inline-size; }
        @container ub-metadata (width < ${breakpoint.medium}) {
            #metadata .metaWrapper:has(> .ustc-bb-attempts) { display: grid; gap: var(--ub-space-12); }
            #metadata .metaWrapper:has(> .ustc-bb-attempts) > .metaSection {
                display: block; padding: 0; border: 0; min-width: 0; overflow-wrap: anywhere;
            }
            #metadata .metaWrapper:has(> .ustc-bb-attempts) .metaLabel { padding-bottom: var(--ub-space-4); }
        }
        @media (prefers-reduced-motion: reduce) {
            .ustc-bb-refresh svg, .ustc-bb-fold summary::before { animation: none !important; transition: none !important; }
        }
    `;
    document.head.appendChild(css);

    // 作业状态。0: 加载中  1: 已提交  2: 未提交  3: 加载失败  4: 已忽略  5: 已评分
    function el(tag, className, ...children) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        node.append(...children.filter(child => child !== null && child !== undefined));
        return node;
    }

    const num = text => el('span', 'ustc-bb-num', String(text));

    function textButton(className, label, onClick) {
        const button = el('button', className, label);
        button.type = 'button';
        button.addEventListener('click', onClick);
        return button;
    }

    // 标题栏：左边是结论，右边是更新状态和刷新按钮。时间只在一轮更新完成且有结果时改变。
    function createHead(onRefresh, controls = null) {
        const heading = el('h3', 'ustc-bb-heading');
        const text = el('span');
        text.setAttribute('role', 'status');
        const button = textButton('ustc-bb-refresh', null, () => {
            if (button.getAttribute('aria-disabled') !== 'true') onRefresh();
        });
        button.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.7-4M13.5 1.5v3h-3"/></svg>';
        button.title = '刷新作业状态';
        button.setAttribute('aria-label', button.title);
        let running = false;
        let updated = 0;
        return {
            heading,
            node: el('div', controls ? 'ustc-bb-head ustc-bb-portal-head' : 'ustc-bb-head',
                controls || heading, el('div', 'ustc-bb-sync', text, button)),
            title(message) {
                if (heading.textContent !== message) heading.textContent = message;
            },
            sync(busy, allFailed, error = '') {
                if (busy) running = true;
                else if (running) {
                    running = false;
                    if (!allFailed) updated = Date.now();
                }
                const message = busy || error || (updated ? `更新于 ${dateParts(updated).time}` : '');
                if (text.textContent !== message) text.textContent = message;
                button.setAttribute('aria-disabled', String(!!busy));
            },
        };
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

    const CACHE_SCHEMA = 4;
    const SNAPSHOT_MAX_AGE = 5 * 60 * 1000;

    function readCourseCache() {
        try {
            const raw = JSON.parse(localStorage.getItem('ustc-bb-portal') || 'null');
            if (!raw?.data || typeof raw.data !== 'object') return {};
            if (raw.schema === CACHE_SCHEMA) return raw.data;
            // 旧版可能漏查子目录，也没有作业名和截止时间，只保留入口，不能继承计数或状态。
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

    // 找出统计被清除的课程。另一个主页写入新统计时不算，避免两个主页互相触发查询。
    // 更新脚本后，未刷新的标签页仍按旧格式写缓存，换格式会清掉全部统计，同样不算。
    function clearedCourses(oldValue, newValue) {
        try {
            const [before, after] = [oldValue, newValue].map(value => JSON.parse(value));
            if (before?.schema !== CACHE_SCHEMA || after?.schema !== CACHE_SCHEMA) return [];
            return Object.keys(before.data).filter(id => before.data[id].t && after.data[id] && !after.data[id].t);
        } catch (e) {
            return [];
        }
    }

    // 主页日程和作业区首屏共用的逐项快照。due 为毫秒值，0 表示未设置，null 表示未知。
    function toItems(entries) {
        return entries.map(({ contentId, name, link, due, status, extra }) => ({
            id: contentId, name, link, due: due ?? null, s: status, e: extra ?? null,
        }));
    }

    // 门户和作业区共享逐项状态，切换页面时立即显示上次结果，同时重新核验。
    function syncPortalCount(courseId, unsub, url, entries = [], folderFailures = 0) {
        saveCourseCache(courseId, { u: unsub, hw: true, url, items: toItems(entries), total: entries.length,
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

    // ---------- 截止时间：一律按北京时间计算，与 BB 页面一致，不受电脑时区影响 ----------
    const HOUR = 36e5;
    const DAY = 24 * HOUR;
    const BEIJING = 8 * HOUR;

    function dayStart(ms) {
        return Math.floor((ms + BEIJING) / DAY) * DAY - BEIJING;
    }

    function dateParts(ms) {
        const date = new Date(ms + BEIJING);
        return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(),
            weekday: date.getUTCDay(), time: date.toISOString().slice(11, 16) };
    }

    // 相隔半年以上才写年份，避免往年作业被看成今年的。
    function monthDay(ms, now) {
        const { year, month, day } = dateParts(ms);
        return `${Math.abs(ms - now) > 180 * DAY ? `${year} 年 ` : ''}${month} 月 ${day} 日`;
    }

    function remaining(due, now) {
        const ms = due - now;
        if (ms < HOUR) return [Math.max(1, Math.floor(ms / 6e4)), '分钟'];
        return ms < DAY ? [Math.floor(ms / HOUR), '小时'] : [Math.floor(ms / DAY), '天'];
    }

    // 四档倒计时。0 为未设期限，null 为未读到截止时间。
    function dueTone(due, now) {
        if (due === 0) return 'due-unset';
        if (!due || due <= now) return null;
        const ms = due - now;
        if (ms < DAY) return 'due-1';
        if (ms < 3 * DAY) return 'due-3';
        if (ms < 5 * DAY) return 'due-5';
        return 'due-far';
    }

    // 「两周内」指含今天在内的 14 天，与日历尺的 14 格一致。
    function groupTasks(tasks, now) {
        const end = dayStart(now) + 14 * DAY;
        const dated = tasks.filter(task => task.due).sort((a, b) => a.due - b.due);
        return {
            upcoming: dated.filter(task => task.due > now && task.due < end),
            undated: tasks.filter(task => !task.due),
            later: dated.filter(task => task.due >= end),
            overdue: dated.filter(task => task.due <= now).reverse(),
        };
    }

    // 单项页面只识别「2027年1月10日 星期日 下午11:59」这类写法，其余格式算未知，不猜测。
    function parseDue(text) {
        const match = /(\d{4})年(\d{1,2})月(\d{1,2})日(?:星期.)?(上午|下午)?(\d{1,2}):(\d{2})/.exec(text.replace(/\s+/g, ''));
        if (!match) return null;
        const [, year, month, day, half, hour, minute] = match;
        const hours = half ? hour % 12 + (half === '下午' ? 12 : 0) : Number(hour);
        return Date.UTC(year, month - 1, day, hours, minute) - BEIJING;
    }

    // 上载页的日期在 #metadata，复查页在 #assignmentInfo，都是标签后面紧跟内容。
    function readDue(doc) {
        const box = doc.getElementById('assignmentInfo') || doc.getElementById('metadata');
        if (!box) return null;
        const label = [...box.querySelectorAll('h3, .metaLabel')].find(node => /截止日期|到期日期|Due Date/i.test(node.textContent));
        return label ? parseDue(label.nextElementSibling?.textContent || '') : 0;
    }

    // 查询结果统一为 [状态, 成绩, 截止时间]。
    async function queryStatus(link) {
        try {
            const html = await fetchWithRetry(link, true);
            if (html === null) return [3, null, null];
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const title = doc.getElementById('pageTitleText')?.textContent?.trim() ?? '';
            if (/^(上载作业|Upload Assignment)/i.test(title)) {
                return [2, null, readDue(doc)];
            } else if (/^(复查提交历史记录|Review Submission History)/i.test(title)) {
                const grade = doc.getElementById('aggregateGrade');
                const suffix = doc.getElementById('aggregateGrade_pointsPossible');
                const score = grade ? parseFloat(grade.value) : NaN;
                if (!isNaN(score)) {
                    return [5, `${score}${suffix ? suffix.textContent.trim() : ''}`, readDue(doc)];
                }
                return [1, null, readDue(doc)];
            }
            return [3, null, null];
        } catch (e) {
            console.warn(`[USTC BB Helper] Query "${link}" failed:`, e);
            return [3, null, null];
        }
    }

    const normalizeName = name => name.replace(/\s+/g, ' ').trim();

    // 「我的成绩」一次返回全课状态和截止时间。只匹配唯一的作业标题，不猜测重名；
    // 状态无法判断时记为 0，由单项查询确认，截止时间仍然可用。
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
            const raw = row.getAttribute('duedate');
            const due = /^\d+$/.test(raw) ? Number(raw) : null;
            let result = [0, null, due];
            if (needsGrading || row.classList.contains('submitted_item_row') || /^(已提交|Submitted)$/i.test(activity) || history) {
                const score = parseFloat(grade);
                const suffix = row.querySelector('.pointsPossible')?.textContent.trim() || '';
                result = Number.isFinite(score) ? [5, `${score}${suffix ? ' ' + suffix : ''}`, due] : [1, null, due];
            } else if (row.classList.contains('upcoming_item_row') && /^(尚未评分|Not graded)$/i.test(activity)
                && grade === '-' && !row.querySelector('.gradeStatus img, .gradeStatus .tooltip')) {
                result = [2, null, due];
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
            const siblings = allEntries.filter(entry => entry.courseId === courseId);
            const gradeOf = entry => {
                const name = normalizeName(entry.name);
                return siblings.filter(other => normalizeName(other.name) === name).length === 1 ? grades.get(name) : null;
            };
            // 已忽略的作业不查状态，截止时间随成绩表一起得到。
            for (const entry of siblings) entry.due = gradeOf(entry)?.[2] ?? entry.due;
            await Promise.all(courseEntries.map(async entry => {
                const grade = gradeOf(entry);
                const [status, extra, due] = grade?.[0] ? grade : await queryStatus(entry.link);
                if (status === 1 || status === 5) markSubmitted(entry.contentId, true, status, extra);
                else if (status === 2) markSubmitted(entry.contentId, false);
                onResult(entry, [status, extra, grade?.[2] ?? due ?? null]);
            }));
        }));
    }

    function isListPath(pathname) {
        return /^\/webapps\/blackboard\/content\/(?:listContent(?:Editable)?|contentWrapper)\.jsp$/i.test(pathname);
    }

    function contentList(doc) {
        return doc.querySelector('#content_listContainer, #contentList, .contentList, .contentListPlain');
    }

    // BB 在空目录中通常不输出 contentList，而是留空 #containerdiv 或放置 .noItems 占位块；
    // 仍须排除登录页、报错页和含其他内容的未知页面，避免把加载失败误判为空目录。
    function isEmptyListPage(doc) {
        if (doc.querySelector('#login, form[action*="login"], .receipt.bad, #badMsg1, #inlineReceipt_bad, #error_detail')) {
            return false;
        }
        const title = doc.querySelector('#pageTitleText')?.textContent?.trim() || '';
        if (/^(?:错误|拒绝访问|无法访问|Error|Access Denied)(?:$|\s*[:：])/i.test(title)) return false;
        const container = doc.querySelector('#containerdiv');
        if (!container) return !!doc.querySelector('#content .noItems, #content .container-empty');
        if (container.matches?.('.noItems, .container-empty') || container.querySelector?.('.noItems, .container-empty')) {
            return true;
        }
        if (!doc.querySelector('#pageTitleText, #courseMenuPalette, #breadcrumbs, #crumb, .breadcrumbs')) {
            return false;
        }
        const clone = container.cloneNode ? container.cloneNode(true) : container;
        clone.querySelectorAll?.('script, style, .hideoff, .hideme').forEach(node => node.remove());
        if (clone.querySelector?.('a[href], ul, ol, table, iframe, frame, button, input:not([type="hidden"]), select, textarea')) {
            return false;
        }
        const text = normalizeName(clone.textContent || '');
        return !text || /^(?:(?:看起来|似乎).{0,6}没有任何内容|没有(?:可|要)显示的(?:内容|项目)|无(?:可|要)显示的(?:内容|项目)|未找到(?:任何)?(?:内容|项目)|(?:该|此)?文件夹为空|暂无内容|目前没有内容|现在可以添加内容|It'?s time to add content|It looks like there'?s nothing here|Nothing to display|No (?:content|items)|There (?:is no content|are no items)|This folder is empty)/i.test(text);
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
        // 未识别到列表、内容框架或空目录时保留失败标记，不能按空目录处理。
        const frames = readItems(doc, url, courseId, true);
        if (frames.length) return frames;
        return isEmptyListPage(doc) ? [] : null;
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
        entries.forEach(entry => { entry.status = entry.ignored ? 4 : 0; });
        const progress = { ...result, pending: unknown.length, failed, items: toItems(entries), total: entries.length,
            ignored: entries.length - unknown.length };
        onProgress({ ...progress });
        if (unknown.length) await refreshStatuses(unknown, (entry, [status, extra, due]) => {
            Object.assign(entry, { status, extra, due });
            progress.items = toItems(entries);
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

    // ---------- 作业区：标注每个作业的提交状态和截止时间 ----------
    function homeworkHeading({ unsubmitted, busy, failed, folderFailures, total, ignored }) {
        if (unsubmitted) return `${unsubmitted} 项作业未提交`;
        if (busy) return '正在加载作业';
        if (failed) return `${failed} 项作业加载失败`;
        if (folderFailures) return '部分加载失败';
        if (!total) return '暂无作业';
        return ignored ? '暂无未提交的作业' : '作业已全部提交';
    }

    // value 是要突出的数字，前后的文字分开放。
    function describeState({ status, extra, due }, now) {
        const when = due ? `${monthDay(due, now)} ${dateParts(due).time} 截止` : due === 0 ? '未设截止时间' : '';
        if (status === 5) {
            const [score, full] = String(extra ?? '').split('/').map(part => part.trim());
            return score ? { tone: 'score', value: score, after: full ? ` / ${full}` : '', when: '已评分' }
                : { tone: 'done', text: '已评分', when };
        }
        if (status === 1) return { tone: 'done', text: '已提交，待评分', when };
        if (status === 4) return { tone: 'done', text: '已忽略', when };
        if (status === 3) return { tone: 'open', text: '加载失败', when, retry: true };
        if (status !== 2) return { tone: 'done', text: '正在加载', when };
        if (!due) return { tone: dueTone(due, now) || 'open', text: '未提交', when: when || '截止时间见作业页面' };
        if (due <= now) return { tone: 'open', text: '逾期未提交', when };
        const [value, unit] = remaining(due, now);
        return { tone: dueTone(due, now) || 'open', before: '剩余 ', value, after: ` ${unit}`, when };
    }

    // 内容不变时不重建，避免键盘焦点从「重试」上丢失。
    function renderState(box, entry, now, onRetry) {
        const view = describeState(entry, now);
        const key = JSON.stringify(view);
        if (box.stateKey === key) return;
        box.stateKey = key;
        box.dataset.tone = view.tone;
        box.replaceChildren(el('strong', '', view.text, view.before, view.value && num(view.value), view.after));
        if (view.when) box.append(el('div', '', view.when));
        if (view.retry) box.append(textButton('ustc-bb-link', '重试', onRetry));
    }

    function renderFolder(row, mode, filtering) {
        const { members, hint, hw } = row;
        if (!members) return; // 目录仍在读取，保持「正在加载」
        const loading = members.some(entry => entry.status === 0);
        const failed = row.failed || members.some(entry => entry.status === 3);
        const count = members.filter(entry => entry.status === 2).length;
        hint.textContent = count ? `${count} 项未提交${failed ? '，部分加载失败' : ''}`
            : loading ? '正在加载'
            : failed ? '部分加载失败'
            : !members.length ? '暂无作业'
            : members.every(entry => entry.ignored) ? '已忽略'
            : members.some(entry => entry.ignored) ? '无待交' : '已全部提交';
        hw.dataset.tone = count || (failed && !loading) ? 'open' : 'done';
        // 没查完整的文件夹里可能还有符合条件的作业，筛选时不能藏起来。
        hw.hidden = filtering && !failed && !members.some(mode.matches);
    }

    async function initHwList() {
        const url = new URL(location.href);
        const courseId = url.searchParams.get('course_id');
        const hwList = contentList(document);
        if (!courseId || (!hwList && !isEmptyListPage(document))) return;
        const rows = hwList ? readItems(hwList, url, courseId) : [];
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
        const saved = new Map((snapshot?.items || []).map(item => [item.id, item]));
        const recent = snapshot?.t && Date.now() - snapshot.t < SNAPSHOT_MAX_AGE;
        // 截止时间很少变动，旧快照也可先用；提交状态只信任几分钟内的快照。
        function restoreEntry(entry) {
            const { contentId, ignored } = entry;
            const previous = contentId ? saved.get(contentId) : null;
            const cached = recent && [1, 2, 5].includes(previous?.s) ? previous : submitted[contentId];
            entry.status = ignored ? 4 : cached && [1, 2, 5].includes(cached.s) ? cached.s : 0;
            entry.extra = entry.status === 5 ? cached.e : null;
            entry.due = previous?.due ?? null;
            entry.refreshing = !ignored;
        }
        entries.forEach(restoreEntry);

        try { applyColors(JSON.parse(localStorage.getItem('ustc-bb-colors') || 'null')); } catch (e) { /* ignore */ }
        // 编辑版页面的行里有菜单和拖动手柄，不改排版，只在标题下方显示状态。
        const editable = /Editable\.jsp$/i.test(path);
        if (!editable) {
            hwList.classList.add('ustc-bb-list');
            for (const hw of hwList.children) {
                if (hw.querySelector(':scope > .item')) hw.classList.add('ustc-bb-row');
            }
        }
        for (const row of [...folders, ...direct]) {
            row.hw.classList.add('ustc-bb-assignment');
            row.state = el('div', 'ustc-bb-state');
            if (row.folder) row.hint = row.state.appendChild(el('strong', '', '正在加载'));
            else row.toggle = textButton('ustc-bb-ignore', '忽略', () => {});
            const nodes = row.folder ? [row.state] : [row.state, row.toggle];
            if (row.hw.classList.contains('ustc-bb-row')) row.hw.append(...nodes);
            else (row.a.closest('h3') || row.a).after(el('div', 'ustc-bb-inline', ...nodes));
        }

        const head = createHead(() => {
            // 文件夹只在打开页面时读取，读取失败后重新载入整页。
            if (folderFailures) location.reload();
            else refreshList();
        });
        const note = el('p', 'ustc-bb-note');
        const filters = el('div', 'ustc-bb-tabs');
        filters.setAttribute('role', 'group');
        filters.setAttribute('aria-label', '筛选作业');
        const modes = [
            { label: '全部', none: '暂无作业', matches: () => true },
            { label: '未提交', none: '暂无未提交的作业', matches: entry => entry.status === 2 },
            { label: '已提交', none: '暂无已提交的作业', matches: entry => entry.status === 1 || entry.status === 5 },
            { label: '已忽略', none: '暂无已忽略的作业', matches: entry => entry.status === 4 },
        ];
        let activeFilter = 0;
        const filterButtons = modes.map((mode, index) => {
            const count = num('');
            const button = filters.appendChild(textButton('', mode.label, () => {
                activeFilter = index;
                render();
            }));
            button.append(count);
            return { button, count };
        });
        const panel = el('section', 'ustc-bb ustc-bb-page', head.node, note, filters);
        panel.setAttribute('aria-label', '作业状态');
        // BB 的列表自带负的上外边距，编辑版不改列表样式，要留出这段距离，否则会盖住筛选标签。
        if (editable) panel.style.marginBottom = `calc(var(--ub-space-16) - ${Math.min(0, parseFloat(getComputedStyle(hwList).marginTop) || 0)}px)`;
        hwList.before(panel);
        const empty = el('p', 'ustc-bb-empty');
        empty.hidden = true;
        hwList.after(empty);

        function render() {
            const now = Date.now();
            const totals = modes.map(mode => entries.filter(mode.matches).length);
            const pending = entries.filter(entry => entry.status === 0 || entry.refreshing).length;
            const failed = entries.filter(entry => entry.status === 3).length;
            const busy = scanning || pending > 0;
            head.title(homeworkHeading({ unsubmitted: totals[1], busy, failed, folderFailures,
                total: entries.length, ignored: totals[3] }));
            head.sync(pending ? `正在更新，剩余 ${pending} 项作业` : scanning ? '正在更新' : '',
                failed > 0 && failed === entries.length - totals[3]);
            note.hidden = busy || !(folderFailures || (failed && totals[1]));
            note.textContent = [folderFailures && `${folderFailures} 个文件夹`, failed && `${failed} 项作业`]
                .filter(Boolean).join('、') + '加载失败，结果可能不完整';
            filterButtons.forEach(({ button, count }, index) => {
                count.textContent = totals[index];
                button.setAttribute('aria-pressed', String(activeFilter === index));
                button.setAttribute('aria-label', `${modes[index].label} ${totals[index]}`);
            });
            for (const folder of folders) renderFolder(folder, modes[activeFilter], activeFilter !== 0);
            for (const { hw, a, state, toggle, entry } of direct) {
                const { status, ignored, name } = entry;
                const locked = status === 0 || entry.refreshing;
                const hidden = !modes[activeFilter].matches(entry);
                // 在禁用按钮/隐藏行之前转移焦点，避免键盘用户的焦点落回页面顶部。
                if ((hidden && hw.contains(document.activeElement)) || (locked && toggle === document.activeElement)) {
                    filterButtons[activeFilter].button.focus();
                }
                renderState(state, entry, now, () => {
                    a.focus();
                    refresh([entry]);
                });
                toggle.disabled = locked;
                toggle.textContent = ignored ? '恢复' : '忽略';
                toggle.title = locked ? '正在更新，请稍候' : ignored ? '恢复后重新计入并更新状态' : '忽略后不计入未提交数量';
                toggle.setAttribute('aria-label', `${ignored ? '恢复' : '忽略'}作业：${name}`);
                hw.classList.toggle('ustc-bb-ignored', ignored);
                hw.hidden = hidden;
            }
            const missing = failed + folderFailures;
            empty.hidden = totals[activeFilter] > 0 || (activeFilter === 0 && folders.length > 0);
            empty.textContent = busy ? '正在加载作业' : modes[activeFilter].none + (missing ? `，另有 ${missing} 项加载失败` : '');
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
            await refreshStatuses(toRefresh, (entry, [status, extra, due]) => {
                if (entry.refreshToken !== token) return;
                Object.assign(entry, { status, extra, due: due ?? entry.due, refreshing: false });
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
        // 页面长时间开着时，剩余时间随之更新。
        const updateTimes = () => { if (!document.hidden) render(); };
        setInterval(updateTimes, 60000);
        document.addEventListener('visibilitychange', updateTimes);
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

    // ---------- 主页「当前学期课程」：两周日历、作业日程和课程列表 ----------
    function portalHeading({ upcoming, undated, later, overdue }, { loading, failed, allFailed, total, ignored }) {
        if (upcoming.length) return `两周内有 ${upcoming.length} 项作业待提交`;
        if (loading) return '正在加载作业';
        if (later.length || undated.length) return '两周内无待提交作业';
        if (allFailed && !overdue.length) return '作业加载失败';
        if (failed) return '暂未发现待提交作业';
        if (overdue.length) return '两周内无待提交作业';
        if (ignored) return '暂无未提交的作业';
        return total ? '作业已全部提交' : '暂无作业';
    }

    function courseSummary(items) {
        let count = 0, courses = 0, stale = 0, checked = false;
        for (const item of items) {
            if (item.ready && (!item.failed || item.total !== undefined)) checked = true;
            if (!item.unsub) continue;
            count += item.unsub;
            courses++;
            if (item.stale) stale += item.unsub;
        }
        // 所有查询都失败或尚无结果时，不能把未知总数写成零。
        const unavailable = !checked && !count;
        return { count: unavailable ? '—' : count, courses: unavailable ? '—' : courses, stale };
    }

    function courseState({ unsub, ready, failed, total, ignored, hasHw, stale, previousCount }) {
        if (unsub > 0) {
            const detail = stale ? '上次结果' : ready && failed ? '部分加载失败' : '';
            return { status: 'open', label: ' 项未提交', detail, retry: ready && !!(stale || failed) };
        }
        if (!ready) return { status: 'busy', label: previousCount === 0 ? '正在更新' : '正在加载' };
        if (failed) return { status: 'error', label: total === undefined ? '加载失败' : '部分加载失败', retry: true };
        if (!hasHw) return { status: 'none', label: '无作业区' };
        if (!total) return { status: 'none', label: '暂无作业' };
        if (ignored) return { status: 'ignored', label: ignored === total ? '已忽略' : '无待交' };
        return { status: 'done', label: '已全部提交' };
    }

    // 课程的待交数量可以沿用缓存，最近截止只采用本轮已确认的作业。
    function courseDeadlines({ ready, stale, tasks }, now) {
        let next = null, late = 0;
        if (!ready || stale) return { next, late };
        for (const task of tasks) {
            if (!task.due) continue;
            if (task.due <= now) late++;
            else if (!next || task.due < next.due) next = task;
        }
        return { next, late };
    }

    function outline(d) {
        const ns = 'http://www.w3.org/2000/svg';
        const icon = document.createElementNS(ns, 'svg');
        for (const [attr, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
            'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'ustc-bb-icon', 'aria-hidden': 'true' })) {
            icon.setAttribute(attr, value);
        }
        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', d);
        icon.append(path);
        return icon;
    }

    // 层叠山脊和水面均为内嵌矢量，随门户主题着色，无图片请求。
    function horizon() {
        const ns = 'http://www.w3.org/2000/svg';
        const scene = document.createElementNS(ns, 'svg');
        const draw = (type, attrs, parent = scene) => {
            const node = document.createElementNS(ns, type);
            for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
            return parent.appendChild(node);
        };
        scene.setAttribute('viewBox', '0 0 380 148');
        scene.setAttribute('preserveAspectRatio', 'none');
        scene.setAttribute('aria-hidden', 'true');
        scene.setAttribute('class', 'ustc-bb-horizon');
        const defs = draw('defs', {});
        function gradient(id, colors, vertical = true) {
            const node = draw('linearGradient', {id: 'ub-hz-'+id, x2: vertical ? '0%' : '100%', y2: vertical ? '100%' : '0%'}, defs);
            for (const [offset, color, opacity = 1] of colors) draw('stop', {offset, 'stop-color': color, 'stop-opacity': opacity}, node);
            return 'url(#ub-hz-'+id+')';
        }
        const sky = gradient('sky', [[0, 'var(--sky)'], [.55, '#fff1da'], [1, 'var(--mist)']]);
        const lake = gradient('lake', [[0, '#fff7e7'], [.35, 'var(--mist)'], [1, 'var(--lake)']]);
        const fog = gradient('fog', [[0, 'var(--paper)'], [.25, 'var(--paper)', .95], [.55, 'var(--paper)', .18], [.8, 'var(--paper)', 0]], false);
        draw('rect', {width: 380, height: 148, fill: sky});
        draw('circle', {cx: 264, cy: 49, r: 30, fill: '#fff7d9', opacity: .30});
        draw('circle', {cx: 264, cy: 49, r: 20, fill: '#fff9e5'});
        let seed = 402;
        const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        function ridge(points, fill, floor, roughness) {
            let d = 'M'+points[0].join(' ');
            function segment(x, y, u, v, r) {
                if (u-x < 2) { d += 'L'+u.toFixed(1)+' '+v.toFixed(1); return; }
                const mid = (x+u)/2, height = (y+v)/2+(random()-.5)*r;
                segment(x, y, mid, height, r*.61);
                segment(mid, height, u, v, r*.61);
            }
            for (let i = 1;i<points.length;i++) segment(...points[i-1], ...points[i], roughness);
            draw('path', {d: d+'V'+floor+'H'+points[0][0]+'Z', fill});
        }
        ridge([[0, 85], [95, 65], [137, 44], [163, 59], [207, 38], [235, 62], [245, 56], [268, 69], [300, 46], [317, 51], [354, 27], [380, 45]], 'var(--far)', 107, 10);
        ridge([[0, 95], [86, 74], [114, 81], [170, 56], [201, 74], [216, 70], [244, 84], [287, 61], [307, 66], [346, 44], [380, 55]], 'var(--mid)', 108, 9);
        ridge([[0, 100], [126, 75], [151, 81], [177, 72], [208, 91], [234, 99], [262, 96], [305, 77], [343, 72], [380, 47]], 'var(--deep)', 107, 7);
        draw('rect', {x: 0, y: 104, width: 380, height: 44, fill: lake});
        for (let i = 0;i<70;i++) {
            const x = 100+random()*280, y = 105+random()*43;
            draw('path', {d: 'M'+x.toFixed(1)+' '+y.toFixed(1)+'h'+(4+random()*26).toFixed(1), stroke: '#fff9ea', 'stroke-opacity': random()*.7, 'stroke-width': .7});
        }
        ridge([[0, 110], [101, 90], [132, 94], [151, 100], [169, 106], [215, 111]], 'var(--deep)', 112, 4);
        ridge([[265, 111], [299, 101], [326, 93], [359, 69], [380, 66]], 'var(--pine)', 112, 7);
        ridge([[237, 148], [279, 139], [306, 127], [339, 121], [359, 113], [380, 106]], 'var(--near)', 148, 6);
        for (let i = 0;i<35;i++) {
            const x = 305+random()*76;
            const y = 130-(x-305)*.29, h = (5+random()*21)*(x-280)/90, w = h*.21;
            draw('path', {d: 'M'+x+' '+(y-h)+'l'+w+' '+(h*.71)+'h-'+w*.5+'l'+w*.9+' '+h*.34+'h-'+w*2.8+'l'+w*.9+' -'+h*.34+'h-'+w*.5+'Z', fill: 'var(--near)'});
        }
        draw('path', {d: 'M200 25q4 -1 6 3q1 -4 5 -5 M218 34q3 -1 5 2q1 -3 4 -4 M187 35q3 0 4 2q1 -3 4 -4', stroke: 'var(--deep)', fill: 'none', 'stroke-width': 1.1, 'stroke-linecap': 'round'});
        draw('rect', {width: 380, height: 148, fill: fog});
        return scene;
    }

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
            // 仅拆分可识别的课程编号前缀；没有编号的名称保持原样。
            const full = normalizeName(a.textContent);
            const [, code = '', name = full] = full.match(/^([A-Za-z0-9][A-Za-z0-9._-]*\.\d{4}[A-Za-z]{2})\s*[:：]\s*(.+)$/) || [];
            return { li, a, courseId, full, code, name, label: name, tasks: [],
                unsub: 0, hasHw: true, ready: false, pending: 0, failed: 0 };
        }).filter(Boolean);
        if (!items.length) return;

        // 必须在改动样式之前读取，否则读到的是助手自己的颜色。
        const colors = { link: getComputedStyle(items[0].a).color };
        const tint = getComputedStyle(h2).backgroundColor;
        if (!/^(transparent|rgba\(.*, 0\))$/.test(tint)) colors.tint = tint;
        applyColors(colors);
        try { localStorage.setItem('ustc-bb-colors', JSON.stringify(colors)); } catch (e) { /* ignore */ }

        for (const item of items) {
            const { li, a, code, full, name } = item;
            const duplicate = code && items.some(other => other !== item && other.name === name);
            if (duplicate) item.label = name + '（' + code + '）';
            // 只拆分纯文本链接，保留 BB 原有的富文本和交互。日程只为同名课程显示编号。
            if (code && !a.childElementCount) {
                a.replaceChildren(el('span', 'ustc-bb-course-name', name),
                    el('small', duplicate ? 'ustc-bb-code' : 'ustc-bb-code ustc-bb-overview-only', code));
            }
            // 保留完整课程名和教师提示；带链接或按钮的内容不隐藏。
            const controls = 'a, button, input';
            const extras = [...li.children].filter(child => !child.contains(a) && !child.matches(controls) && !child.querySelector(controls));
            extras.forEach(child => { child.hidden = true; });
            a.title = [full, ...extras.map(child => normalizeName(child.textContent))].filter(Boolean).join('\n');
            item.caption = li.appendChild(el('span', 'ustc-bb-when'));
            item.caption.hidden = true;
            item.state = li.appendChild(el('span', 'ustc-bb-course-state'));
            li.classList.add('ustc-bb-course');
        }

        const createFold = className => {
            const summary = el('summary');
            const list = el('ul', className);
            return { node: el('details', 'ustc-bb-fold', summary, list), summary, list };
        };
        const VIEW_KEY = 'ustc-bb-portal-view';
        let viewMode = 'agenda';
        try {
            const savedView = localStorage.getItem(VIEW_KEY);
            if (savedView === 'agenda' || savedView === 'courses') viewMode = savedView;
        } catch (e) { /* ignore */ }
        const viewSwitch = el('div', 'ustc-bb-view-switch');
        viewSwitch.setAttribute('role', 'group');
        viewSwitch.setAttribute('aria-label', '切换主页视图');
        const agendaView = el('div', 'ustc-bb-view-agenda');
        const viewButtons = [
            { id: 'agenda', label: '截止日程' },
            { id: 'courses', label: '课程概览' },
        ].map(({ id, label }) => ({ id, btn: viewSwitch.appendChild(textButton('', label, () => setView(id))) }));
        function setView(id) {
            viewMode = id;
            const byCourse = id === 'courses';
            panel.dataset.view = id;
            agendaView.hidden = byCourse;
            focusCard.hidden = !byCourse;
            if (byCourse) {
                if (!scene) focusCard.append(scene = horizon());
                showNext(Date.now());
            }
            summaryNote.hidden = !byCourse || !summaryNote.textContent;
            // 只移动无作业区的列表，保留折叠状态和所有原有链接。
            (byCourse ? panel : noHomework.node).append(noHomework.list);
            for (const { id: btnId, btn } of viewButtons) btn.setAttribute('aria-pressed', String(btnId === id));
            try { localStorage.setItem(VIEW_KEY, id); } catch (e) { /* ignore */ }
        }

        const head = createHead(() => refreshAll(), viewSwitch);
        const note = el('p', 'ustc-bb-note');
        const ruler = el('ul', 'ustc-bb-ruler');
        const only = el('p', 'ustc-bb-only');
        const agenda = el('ul', 'ustc-bb-agenda');
        const clear = el('p', 'ustc-bb-clear', '新作业发布后，将按截止时间显示在此处。');
        const later = createFold('ustc-bb-agenda');
        const overdue = createFold('ustc-bb-agenda');
        const coursesTitle = el('h4', 'ustc-bb-courses-title', '课程作业');
        const noHomework = createFold('ustc-bb-courses');

        const courseTotals = el('span', 'ustc-bb-totals');
        const focusTime = el('span');
        const focusTitle = el('span');
        const focusCourse = el('span', 'ustc-bb-next-course');
        const next = el('a', 'ustc-bb-next',
            el('span', 'ustc-bb-next-time', outline('M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 7v5l3 2'), focusTime),
            el('strong', 'ustc-bb-next-title', focusTitle, outline('M5 19L18 6M6 6h12v12')), focusCourse);
        const focusCard = el('div', 'ustc-bb-focus', next);
        let scene;
        const statusText = el('span');
        const summaryNote = el('p', 'ustc-bb-summary-note',
            outline('M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v6M12 16h.01'), statusText);
        summaryNote.setAttribute('role', 'status');
        const filterText = el('span');
        const filter = textButton('', null, () => setTodo(panel.dataset.todo !== 'true'));
        filter.append(outline('M3 5h18M6 12h12M10 19h4'), filterText);
        filter.setAttribute('aria-pressed', 'false');
        const courseHeader = el('div', 'ustc-bb-index-title', el('h3', '', '本学期课程'), courseTotals, filter);
        function setTodo(show) {
            panel.dataset.todo = String(show);
            filter.setAttribute('aria-pressed', String(show));
        }

        function showNext(now) {
            const busy = loading();
            if (busy && focusCard.getAttribute('aria-busy') === 'true') return;
            focusCard.setAttribute('aria-busy', String(busy));
            const today = dayStart(now);
            const when = due => {
                const day = ['今天', '明天', '后天'][(dayStart(due) - today) / DAY] || monthDay(due, now);
                return day + ' ' + dateParts(due).time;
            };
            let task, owner;
            for (const item of items) {
                const date = item.caption;
                date.hidden = true;
                if (busy) continue;
                const { next: soon, late } = courseDeadlines(item, now);
                if (!soon && !late) continue;
                date.hidden = false;
                date.dataset.tone = soon && soon.due - now < DAY ? 'today' : late ? 'late' : '';
                date.textContent = [late ? late + ' 项逾期' : '', soon ? when(soon.due) : ''].filter(Boolean).join(' · ');
                date.title = soon ? '下次截止时间为' + monthDay(soon.due, now) + ' ' + dateParts(soon.due).time : date.textContent;
                if (soon && (!task || soon.due < task.due)) {
                    task = soon;
                    owner = item;
                }
            }
            if (task) {
                focusTime.textContent = when(task.due) + ' 截止';
                focusTitle.textContent = task.name;
                focusCourse.textContent = owner.label;
                next.href = task.link;
                next.title = task.name + ' · ' + owner.label;
            } else {
                const incomplete = items.some(item => item.failed);
                focusTime.textContent = '最近截止';
                focusTitle.textContent = busy ? '正在更新' : incomplete ? '未查到即将截止的作业' : '暂无即将截止的作业';
                focusCourse.textContent = busy ? '正在读取课程' : incomplete ? '部分课程未能加载' : '可在下方查看各门课程';
                next.removeAttribute('href');
                next.removeAttribute('title');
            }
        }

        const panel = el('section', 'ustc-bb');
        panel.setAttribute('aria-label', '课程作业');
        ul.before(panel);
        ul.classList.add('ustc-bb-courses');
        agendaView.append(head.heading, note, ruler, only, agenda, clear, later.node, overdue.node);
        panel.append(head.node, agendaView, focusCard, summaryNote, courseHeader, coursesTitle, ul, noHomework.node);
        const loading = () => items.some(item => !item.ready);
        setView(viewMode);

        // 有上次结果时，更新期间日程和课程顺序都不动，全部加载完再换一次，避免点击时移位。
        const held = () => loading() && items.some(item => typeof item.previousCount === 'number');

        function updateOverview() {
            const pending = items.filter(item => !item.ready).length;
            const failed = items.filter(item => item.ready && item.failed).length;
            const expired = items.some(item => item.expired);
            head.sync(pending ? `正在更新，剩余 ${pending} 门课程` : '', failed === items.length,
                expired ? '登录已过期，请重新登录' : '');
            note.hidden = pending > 0 || !failed || expired;
            note.textContent = `${failed} 门课程加载失败，结果可能不完整`;

            const { count, courses, stale } = courseSummary(items);
            courseTotals.textContent = items.length + ' 门 · ' + count + ' 项未提交';
            filterText.textContent = '只看待交 · ' + courses;
            if (!pending && (!courses || courses === '—')) setTodo(false);
            filter.disabled = !courses || courses === '—';
            const messages = [];
            if (failed && !expired) messages.push(note.textContent);
            if (stale) messages.push(`含上次结果 ${stale} 项`);
            const message = messages.join(' · ');
            if (message !== statusText.textContent) statusText.textContent = message;
            summaryNote.hidden = viewMode !== 'courses' || !message;
        }

        let picked = null;
        let agendaKey = '';

        function pickDay(day) {
            picked = day;
            const rows = [...agenda.children];
            for (const row of rows) row.hidden = day !== null && row.dataset.day !== String(day);
            for (const button of ruler.querySelectorAll('button')) {
                button.setAttribute('aria-pressed', String(button.dataset.day === String(day)));
            }
            only.hidden = day === null;
            only.replaceChildren();
            if (day === null) return;
            const count = rows.filter(row => !row.hidden).length;
            only.append(`${monthDay(day, Date.now())}截止，共 ${count} 项`, textButton('ustc-bb-link', '查看全部', () => {
                ruler.querySelector(`button[data-day="${day}"]`)?.focus();
                pickDay(null);
            }));
        }

        function taskRow(className, date, task, ...side) {
            const link = el('a', '', task.name);
            link.href = task.link;
            return el('li', className, el('div', 'ustc-bb-date', ...date),
                el('div', 'ustc-bb-task', link, task.item.label), el('div', 'ustc-bb-left', ...side));
        }

        function timeLeft(task, now) {
            const [value, unit] = remaining(task.due, now);
            return [el('strong', '', num(value), ` ${unit}后`), el('div', '', `${dateParts(task.due).time} 截止`)];
        }

        function renderRuler(upcoming, now) {
            const today = dayStart(now);
            const days = [];
            for (let index = 0; index < 14; index++) {
                const start = today + index * DAY;
                const { month, day, weekday } = dateParts(start);
                const due = upcoming.filter(task => dayStart(task.due) === start);
                const className = `ustc-bb-day${index ? '' : ' ustc-bb-today'}${due.length ? ' ustc-bb-has' : ''}`;
                const cell = due.length ? textButton(className, null, () => pickDay(picked === start ? null : start)) : el('div', className);
                cell.append(el('span', '', !index ? '今天' : day === 1 ? `${month} 月` : '日一二三四五六'[weekday]), num(day));
                cell.dataset.day = start;
                if (due.length) {
                    cell.setAttribute('aria-label', `${monthDay(start, now)}，${due.length} 项截止`);
                    cell.append(el('span', 'ustc-bb-bars', ...due.map(task => {
                        const tone = dueTone(task.due, now);
                        return el('i', tone ? `ustc-bb-${tone}` : '');
                    })));
                }
                days.push(el('li', index && weekday === 1 ? 'ustc-bb-monday' : '', cell));
            }
            ruler.replaceChildren(...days);
        }

        function renderAgenda(force = false) {
            const now = Date.now();
            if (viewMode === 'courses') showNext(now);
            if (!force && held()) return;
            const tasks = items.flatMap(item => item.tasks.map(task => ({ ...task, item })));
            const groups = groupTasks(tasks, now);
            const total = items.reduce((sum, item) => sum + (item.total || 0), 0);
            const failed = items.some(item => item.failed);
            const allFailed = items.every(item => item.failed && item.total === undefined);
            const ignored = items.some(item => item.ignored);
            head.title(portalHeading(groups, { loading: loading(), failed, allFailed, total, ignored }));
            clear.hidden = loading() || failed || !total || tasks.length > 0;

            // 内容没有变化时不重建，保留键盘焦点。
            const key = JSON.stringify([dayStart(now), tasks.map(task => [task.name, task.link, task.due, task.item.label,
                dueTone(task.due, now), task.due > now && remaining(task.due, now)])]);
            if (key === agendaKey) return;
            agendaKey = key;
            const active = document.activeElement;
            const focusedDay = ruler.contains(active) ? active.dataset.day : null;
            const focusedLink = [agenda, later.list, overdue.list].some(list => list.contains(active)) ? active.href : null;

            const { upcoming, undated } = groups;
            renderRuler(upcoming, now);
            const today = dayStart(now);
            let last;
            agenda.replaceChildren(...[...upcoming, ...undated].map(task => {
                const day = task.due ? dayStart(task.due) : task.due;
                const first = day !== last;
                last = day;
                const tone = dueTone(task.due, now);
                const className = first ? 'ustc-bb-first' : '';
                if (!task.due) {
                    // 0 表示未设置；null 表示没有读到，不能写成未设期限。
                    const row = task.due === 0 ? taskRow(className, [], task, el('strong', '', '未设期限'))
                        : taskRow(className, [], task, '截止时间见作业页面');
                    if (tone) row.dataset.due = tone;
                    return row;
                }
                const { day: date, weekday } = dateParts(day);
                const name = ['今天', '明天', '后天'][(day - today) / DAY] || '周' + '日一二三四五六'[weekday];
                const row = taskRow(className, first ? [num(date), name] : [el('span', 'ustc-bb-sr', monthDay(day, now))],
                    task, ...timeLeft(task, now));
                if (tone) row.dataset.due = tone;
                row.dataset.day = day;
                for (const [event, lit] of [['mouseenter', true], ['mouseleave', false]]) {
                    row.addEventListener(event, () => ruler.querySelector(`[data-day="${day}"]`)?.classList.toggle('ustc-bb-lit', lit));
                }
                return row;
            }));
            agenda.hidden = !agenda.children.length;

            const fill = (fold, list, label, side) => {
                fold.node.hidden = !list.length;
                fold.summary.textContent = `${label} ${list.length} 项`;
                fold.list.replaceChildren(...list.map(task => {
                    const { month, day } = dateParts(task.due);
                    const tone = dueTone(task.due, now);
                    const row = taskRow('ustc-bb-first', [num(`${month}/${day}`)], task, ...side(task));
                    if (tone) row.dataset.due = tone;
                    row.firstElementChild.title = monthDay(task.due, now);
                    return row;
                }));
            };
            fill(later, groups.later, '两周后截止', task => timeLeft(task, now));
            fill(overdue, groups.overdue, '逾期未提交', task => [`${dateParts(task.due).time} 已截止`]);

            pickDay(upcoming.some(task => dayStart(task.due) === picked) ? picked : null);
            const target = focusedDay ? ruler.querySelector(`button[data-day="${focusedDay}"]`)
                : focusedLink ? [...panel.querySelectorAll('.ustc-bb-task a')].find(link => link.href === focusedLink) : null;
            target?.focus({ preventScroll: true });
        }

        // 缓存只用于先展示上次结果和直达链接，每次进入仍重新检查作业列表。
        let lastRefresh = Date.now();

        function sortCourses(force = false) {
            if (!force && held()) return;
            const done = item => item.ready ? !item.failed : item.previousCount === 0;
            const key = item => item.unsub > 0 ? -item.unsub : done(item) ? 0 : 1;
            const sorted = items.slice().sort((a, b) => key(a) - key(b));
            const focused = panel.contains(document.activeElement) ? document.activeElement : null;
            const place = (list, members) => members.forEach((item, index) => {
                if (list.children[index] !== item.li) list.insertBefore(item.li, list.children[index] || null);
            });
            place(ul, sorted.filter(item => item.hasHw));
            place(noHomework.list, sorted.filter(item => !item.hasHw));
            const without = noHomework.list.children.length;
            noHomework.node.hidden = !without;
            noHomework.summary.textContent = `${without} 门课程未设作业区`;
            coursesTitle.hidden = !ul.children.length;
            if (focused && document.activeElement !== focused) focused.focus({ preventScroll: true });
        }

        function renderCourse(item) {
            const { status, label, detail, retry } = courseState(item);
            const ignored = item.ready && item.ignored ? `已忽略 ${item.ignored} 项` : '';
            const key = [status, label, detail, retry, item.unsub, ignored].join('|');
            if (item.stateKey === key) return;
            item.stateKey = key;
            item.li.dataset.status = status;
            item.li.classList.toggle('ustc-bb-open', item.unsub > 0);
            item.state.title = ignored;
            const value = el('span', 'ustc-bb-course-result', item.unsub > 0 ? num(item.unsub) : null, label);
            item.state.replaceChildren(value);
            if (!detail && !retry && !ignored) return;
            const note = el('small', 'ustc-bb-course-note', detail || null);
            if (ignored) note.append(el('span', 'ustc-bb-course-ignored', detail ? ' · ' + ignored : ignored));
            if (retry) note.append(textButton('ustc-bb-link', '重试', () => {
                if (!item.ready) return;
                item.a.focus();
                queryCourse(item);
            }));
            item.state.append(note);
        }

        function updateBadge(item) {
            renderCourse(item);
            updateOverview();
            sortCourses();
            renderAgenda();
        }

        async function queryCourse(item) {
            const cached = readCourseCache()[item.courseId];
            const unsubmitted = list => (list || []).filter(task => task.s === 2);
            const cachedTasks = unsubmitted(cached?.items);
            // 本页查到过的结果优先；上次没查完整且为 0 时不能当成已全部提交，改用缓存。
            const known = item.queried && (item.unsub > 0 || !item.failed);
            const previousTasks = known ? item.tasks : cachedTasks;
            item.previousCount = known ? item.unsub : cached?.u ?? (cachedTasks.length || undefined);
            item.hasHw = item.queried ? item.hasHw : cached?.hw !== false;
            item.queried = true;
            item.ready = false;
            item.failed = 0;
            item.pending = 0;
            item.expired = false;
            item.stale = item.previousCount > 0;
            item.unsub = item.stale ? item.previousCount : 0;
            item.tasks = item.stale ? previousTasks : [];
            if (cached?.url) {
                item.url = cached.url;
                item.a.href = cached.url;
            }
            updateBadge(item);
            const applyResult = (res, keepPrevious) => {
                item.stale = keepPrevious && item.previousCount > 0;
                item.unsub = item.stale ? item.previousCount : res.u;
                item.tasks = item.stale ? previousTasks : unsubmitted(res.items);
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
            else if (event.key === 'ustc-bb-portal') clearedCourses(event.oldValue, event.newValue).forEach(id => changed.add(id));
            refreshChanged();
        });

        function refreshAll() {
            if (loading()) return;
            // 离开较久后剩余时间已经变化，先按当前时间重排，再开始更新。
            renderAgenda(true);
            lastRefresh = Date.now();
            changed.clear();
            // 先全部置为更新中，避免逐门课程开始时标题和日程反复变化。
            items.forEach(item => { item.ready = false; });
            items.forEach(item => queryCourse(item));
        }
        window.addEventListener('pageshow', event => {
            if (event.persisted) refreshAll();
        });
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) return;
            if (Date.now() - lastRefresh > 60000) refreshAll();
            refreshChanged();
        });
        setInterval(() => {
            if (!document.hidden && !loading()) renderAgenda();
        }, 60000);
        items.forEach(item => queryCourse(item));
        sortCourses(true);
        renderAgenda(true);
    }

    // Last 为 BB 默认项，不额外显示；仅在教师改为非默认计分方式时提示。
    const SCORING_MODELS = {
        Highest: '按最高分计分',
        Lowest: '按最低分计分',
        First: '按第一次评分计分',
        Average: '按平均分计分',
    };

    function describeAttempts(grading) {
        const allowed = grading?.attemptsAllowed;
        if (!Number.isInteger(allowed) || allowed < 0) return null;
        const label = allowed === 0 ? '不限次' : allowed === 1 ? '仅 1 次' : `最多 ${allowed} 次`;
        const sub = allowed === 1 ? '' : (SCORING_MODELS[grading.scoringModel] || '');
        return { label, sub };
    }

    async function queryAssignmentAttempts(courseId, contentId) {
        if (!courseId || !contentId) return null;
        const url = `/learn/api/public/v2/courses/${encodeURIComponent(courseId)}/gradebook/columns?contentId=${encodeURIComponent(contentId)}`;
        const text = await fetchWithRetry(url);
        if (text === null) return null;
        try {
            const data = JSON.parse(text);
            const results = Array.isArray(data?.results) ? data.results : [];
            const column = results.find(item => item?.contentId === contentId);
            return describeAttempts(column?.grading);
        } catch (e) {
            return null;
        }
    }

    async function initAssignment() {
        const params = new URLSearchParams(location.search);
        const courseId = params.get('course_id') || document.getElementById('course_id')?.value;
        const contentId = params.get('content_id') || document.getElementById('content_id')?.value;
        // 查看/提交作业后状态可能变化，使主页缓存中该课程的数目失效
        if (courseId) invalidatePortal(courseId);
        if (contentId) markSubmitted(contentId, false);
        const wrapper = document.querySelector('#metadata .metaWrapper');
        const infoBox = !wrapper && document.getElementById('assignmentInfo');
        if (!wrapper && !infoBox) return;
        const info = await queryAssignmentAttempts(courseId, contentId);
        if (!info) return;
        if (wrapper) {
            const label = el('div', 'metaLabel', '允许提交次数');
            label.id = 'ustc-bb-attempts-label';
            const field = el('div', 'metaField', info.label, info.sub ? el('span', 'metaSubInfo', info.sub) : null);
            field.setAttribute('aria-describedby', label.id);
            wrapper.append(el('div', 'metaSection ustc-bb-attempts', label, field));
        } else if (infoBox) {
            infoBox.append(el('h3', '', '允许提交次数'), el('p', '', info.sub ? `${info.label}（${info.sub}）` : info.label));
        }
    }

    if (isContentList) initHwList();
    else if (isPortal) initPortal();
    else if (isAssignment) initAssignment();
})();
