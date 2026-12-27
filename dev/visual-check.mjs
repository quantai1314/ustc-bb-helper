// 可选开发工具。使用独立浏览器和随机本机端口，不读真实 BB 或个人 Chrome 配置。
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { server } from './preview.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const out = fileURLToPath(new URL('../output/playwright/', import.meta.url));
await mkdir(out, { recursive: true });
const errors = [];
const ready = '.ustc-bb-refresh[aria-disabled="false"]';

async function capture(page, name, target = page, hover = false) {
    await page.evaluate(() => document.fonts.ready);
    if (hover) await target.locator('h2').hover();
    else await page.mouse.move(0, 0);
    await target.screenshot({ path: out + name + '.png', fullPage: target === page, animations: 'disabled' });
    const issues = await page.evaluate(() => {
        const problems = [];
        const visible = selector => [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length);
        const rect = el => el.getBoundingClientRect();
        const root = document.documentElement;
        if (root.scrollWidth > root.clientWidth + 1) problems.push('页面横向溢出 ' + (root.scrollWidth - root.clientWidth));
        for (const el of visible('.ustc-bb, .ustc-bb-focus, .ustc-bb-list, .ustc-bb-row, .ustc-bb-state, .ustc-bb-task, .ustc-bb-course, .ustc-bb-day, .ustc-bb-tabs button, .ustc-bb-attempts')) {
            if (el.scrollWidth > el.clientWidth + 1) problems.push(el.className + ' 溢出 ' + (el.scrollWidth - el.clientWidth));
        }
        for (const selector of ['.ustc-bb-task', '.ustc-bb-row > .item', '.ustc-bb-row > .ustc-bb-state']) {
            const starts = visible(selector).map(el => rect(el).left);
            if (Math.max(...starts) - Math.min(...starts) > 1) problems.push(selector + ' 左边线不齐');
        }
        for (const row of visible('.ustc-bb-agenda > li, .ustc-bb-course, .ustc-bb-row, .ustc-bb-head, .ustc-bb-index-title, .ustc-bb-tabs')) {
            const boxes = [...row.querySelectorAll(':scope > :not(.ustc-bb-course-state), :scope > .ustc-bb-course-state > *')]
                .map(rect).filter(r => r.width && r.height);
            for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
                if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
                    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) problems.push(row.className + ' 内容重叠');
            }
        }
        for (const label of visible('#metadata .metaLabel')) {
            const range = document.createRange();
            range.selectNodeContents(label);
            if (range.getClientRects().length > 1) problems.push(label.textContent + ' 标签被挤换行');
        }
        for (const row of visible('.ustc-bb-agenda > li, .ustc-bb-row')) {
            const style = getComputedStyle(row);
            const gap = style.getPropertyValue(row.classList.contains('ustc-bb-row') ? '--ub-space-16' : '--ub-space-8');
            if (style.paddingTop !== gap.trim() || style.paddingBottom !== gap.trim()) problems.push('行留白不一致');
        }
        for (const button of visible('.ustc-bb-refresh')) {
            const icon = rect(button.querySelector('svg')), box = rect(button);
            if (Math.abs(icon.left + icon.right - box.left - box.right) > 2 ||
                Math.abs(icon.top + icon.bottom - box.top - box.bottom) > 2) problems.push('刷新图标偏心');
        }
        for (const code of visible('.ustc-bb-code')) {
            const name = code.previousElementSibling;
            if (Math.abs(rect(name).left - rect(code).left) > 1 || rect(code).top < rect(name).bottom ||
                parseFloat(getComputedStyle(code).fontSize) >= parseFloat(getComputedStyle(name).fontSize)) {
                problems.push('课号对齐或层级异常');
            }
            if (code.scrollWidth > code.clientWidth + 1 || rect(code).bottom > rect(code.parentElement).bottom + 1) {
                problems.push('课程号被裁切');
            }
        }
        for (const task of visible('.ustc-bb-task')) {
            const title = task.querySelector('a');
            if (parseFloat(getComputedStyle(title).fontSize) <= parseFloat(getComputedStyle(task).fontSize)) problems.push('任务标题层级丢失');
        }
        return [...new Set(problems)];
    });
    console.log(name, issues.length ? issues : 'OK');
    errors.push(...issues.map(issue => name + ': ' + issue));
}

// 在同一宽视口下精确改变内容宽度，避免把宿主的内边距算进断点。
async function checkBoundary(page, container, child, sizes) {
    const result = await page.locator(container).evaluate((el, { child, sizes }) => {
        const old = el.style.width;
        const result = sizes.map(([width]) => {
            el.style.width = width + 'px';
            return [el.clientWidth, getComputedStyle(el.querySelector(child)).gridTemplateColumns.split(' ').length];
        });
        el.style.width = old;
        return result;
    }, { child, sizes });
    if (JSON.stringify(result) !== JSON.stringify(sizes)) errors.push(child + ' 临界宽度列数 ' + JSON.stringify(result));
}

async function inspect(browser, origin, width, compact = false, theme = 'default') {
    const page = await browser.newPage({
        viewport: { width, height: 960 },
        locale: 'zh-CN', reducedMotion: 'reduce'
    });
    page.setDefaultTimeout(12000);
    const label = theme !== 'default' ? theme : compact ? 'column-260' : String(width);
    page.on('pageerror', e => errors.push(label + ': ' + e.message));
    if (theme !== 'default') {
        await page.addInitScript(value => localStorage.setItem('bb-preview-theme', value), theme);
    }
    await page.goto(origin + (compact ? '/?compact=1' : '/'));
    await page.locator(ready).waitFor();
    const card = page.locator('section.portlet');
    const portal = compact || theme !== 'default' ? card : page;
    if (await page.locator('#preview-theme').inputValue() !== theme) errors.push(label + ' 预览皮肤错误');
    if (theme === 'default') {
        const colors = await card.evaluate(el => [
            getComputedStyle(el).backgroundColor, getComputedStyle(document.documentElement).getPropertyValue('--ustc-bb-link').trim()
        ]);
        if (colors[0] !== 'rgb(239, 237, 227)' || colors[1] !== 'rgb(0, 116, 139)') errors.push(label + ' 默认色异常 ' + colors);
    }
    await page.locator('.ustc-bb-ruler > li').nth(13).waitFor();
    await page.locator('.ustc-bb-focus[aria-busy="false"] .ustc-bb-next[href]').waitFor();
    const aboveTabs = await card.evaluate(el => {
        const focus = el.querySelector('.ustc-bb-focus')?.getBoundingClientRect();
        const head = el.querySelector('.ustc-bb-portal-head')?.getBoundingClientRect();
        return !!focus && !!head && focus.bottom < head.top;
    });
    if (!aboveTabs) errors.push(label + ' 山景卡片未位于标签栏上方');
    await capture(page, 'agenda-' + label, portal);
    if (!compact && width === 1440 && theme === 'default') {
        await capture(page, 'agenda-hover', card, true);
        if (await card.evaluate(el => getComputedStyle(el).backgroundColor) !== 'rgb(255, 255, 255)') errors.push('悬停未切换到白底');
        await checkBoundary(page, '.ustc-bb', '.ustc-bb-ruler', [[447, 7], [448, 14]]);
        await checkBoundary(page, '.ustc-bb', 'ul.ustc-bb-courses', [[479, 1], [480, 2]]);
        const day = page.locator('.ustc-bb-has').first();
        await day.press('Enter');
        await page.locator('.ustc-bb-only button').waitFor();
        if (!await day.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none')) {
            errors.push('键盘日期焦点不可见');
        }
        await capture(page, 'date-focus-' + label, portal);
        await day.press('Enter');
    }
    if (compact) {
        for (const fold of await page.locator('.ustc-bb-fold summary:visible').all()) await fold.click();
        await capture(page, 'expanded-' + label, portal);
    }
    await page.getByRole('button', { name: '课程概览' }).click();
    await page.locator('.ustc-bb-index-title').waitFor();
    await page.locator('.ustc-bb-focus[aria-busy="false"]').waitFor();
    await capture(page, 'courses-' + label, portal);
    if (await card.locator('.ustc-bb-code:visible').count() !== 7 ||
        await card.getByRole('link', { name: '学术交流与职业发展', exact: true }).count() !== 1) errors.push(label + ' 课程编号数量错误');
    if (width === 800) {
        await page.locator('.ustc-bb-index-title button').click();
        await capture(page, 'todo-' + label);
    }
    if (!compact && theme === 'default') {
        await page.locator('nav a').last().click();
        await page.locator('.ustc-bb-list').waitFor();
        await page.locator(ready).waitFor();
        await capture(page, 'homework-' + label);
        if (width === 1440) {
            await checkBoundary(page, '.ustc-bb-list', '.ustc-bb-row', [[639, 2], [640, 4]]);
            await checkBoundary(page, '.ustc-bb-page', '.ustc-bb-tabs', [[319, 2], [320, 4]]);
        }
        const upload = await page.locator('#content1 .item a').getAttribute('href');
        if (width === 800) {
            await page.locator('.ustc-bb-tabs button').nth(1).click();
            await capture(page, 'pending-' + label);
        }
        await page.goto(new URL(upload, origin).href);
        await page.locator('.ustc-bb-attempts').waitFor();
        await capture(page, 'upload-' + label);
    }
    await page.close();
}

async function inspectMany(browser, origin, theme) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'zh-CN', reducedMotion: 'reduce' });
    page.on('pageerror', e => errors.push(theme + ': ' + e.message));
    await page.addInitScript(value => localStorage.setItem('bb-preview-theme', value), theme);
    await page.goto(origin + '/?many=1');
    await page.locator(ready).waitFor();
    await page.locator('.ustc-bb-fold summary:visible').last().click();
    if (await page.locator('.ustc-bb-code:visible').count() !== 2) errors.push(theme + ' 日程应仅标记同名课');
    await page.getByRole('button', { name: '课程概览' }).click();
    const card = page.locator('section.portlet');
    await capture(page, 'many-single-' + theme, card);
    if (theme === 'default') {
        await capture(page, 'many-single-hover', card, true);
        await checkBoundary(page, '.ustc-bb', 'ul.ustc-bb-courses', [[479, 1], [480, 1], [640, 1]]);
    }
    const codes = await card.locator('.ustc-bb-code:visible').allTextContents();
    if (new Set(codes).size !== 13 || !codes.includes('011230.02.2026FA')) errors.push(theme + ' 课程号重复或缺失');
    const rows = card.locator('.ustc-bb-course:visible');
    const singleColumn = await rows.evaluateAll(nodes => {
        const boxes = nodes.map(el => el.getBoundingClientRect());
        return boxes.length === 13 && boxes.every((box, i) =>
            box.left === boxes[0].left && box.right === boxes[0].right && (!i || box.top >= boxes[i - 1].bottom));
    });
    if (!singleColumn) errors.push(theme + ' 课程概览应每行一门、左右对齐');
    await card.locator('.ustc-bb-index-title button').click();
    if (await rows.count() !== 1 || await rows.locator('.ustc-bb-code').textContent() !== 'CS2101.01.2026FA') {
        errors.push(theme + ' 待交课程筛选异常');
    }
    await page.close();
}

const browser = await chromium.launch({ channel: 'chrome' });
try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    await inspect(browser, origin, 1440);
    await inspect(browser, origin, 800);
    await inspect(browser, origin, 1440, true);
    for (const theme of ['default', 'winter']) await inspectMany(browser, origin, theme);
    for (const theme of ['winter', 'spring', 'summer']) await inspect(browser, origin, 1440, false, theme);
} finally {
    await browser.close();
    server.close();
}
console.log('请打开本轮 PNG 复核视觉效果', out);
if (errors.length) throw new Error(errors.join('\n'));
