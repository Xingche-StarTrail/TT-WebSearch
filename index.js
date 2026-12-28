import { GG, MODELS, STANDARD_MODELS, STRATEGIES, PROMPT, options, createEngine } from './engine.js';

import { saveLocal, readLocal, eraseLocal, fillFromHost } from './vault.js';

const id = 'ttWebSearch';
const context = () => globalThis.SillyTavern?.getContext?.();
const config = () => options(context()?.extensionSettings?.[id]);
let key = '';
let keyVersion = 0;
let keyReady = Promise.resolve();
const keySlot = () => context()?.extensionSettings?.[id]?.slot || '';
let panel;
let timer;
let disabled = false;
let status = '等待本轮消息';
const releases = [];

function report(message) {
    status = message;
    if (!panel) return;
    panel.querySelector('output').textContent = message;
    panel.querySelector('[data-stop]').hidden = !engine.running || !/^(检索 |.*等待重试)/.test(message);
}
function updateMode() {
    if (!panel) return;
    const name = panel.querySelector('[name=strategy]').value;
    const button = panel.querySelector('[data-manual]');
    if (!STRATEGIES[name]) return;
    panel.querySelector('[data-strategy]').textContent = STRATEGIES[name][1];
    button.hidden = name !== 'manual';
    button.disabled = !panel.querySelector('[name=enabled]').checked || engine.running;
    button.textContent = engine.armed ? '取消下一轮检索' : '仅下一轮检索';
    button.setAttribute('aria-pressed', String(engine.armed));
    panel.querySelector('[data-clear]').disabled = engine.running;
}
const engine = createEngine({
    onState: updateMode,
    getContext: context, getOptions: config, getKey: async () => { await keyReady; return key; }, notify: report,
});
globalThis.TTWebSearchBeforeReply = async (...args) => {
    if (!disabled) {
        try {
            if (config().enabled && !bound) {
                report('停止监听尚未就绪，已中止正文');
                args[2](true);
                return;
            }
            await engine.intercept(...args);
        } catch {
            args[2](true);
            report('宿主接口异常，已中止正文');
        }
    }
};

let bound = false;
function listen(ctx) {
    const bus = ctx.eventSource;
    const types = ctx.eventTypes;
    if (bound || !types?.GENERATION_STOPPED || !types.CHAT_CHANGED || !types.GENERATION_ENDED
        || !bus?.on || !(bus.removeListener || bus.off)) return;
    function on(name, callback) {
        if (!name) return;
        bus.on(name, callback);
        releases.push(() => (bus.removeListener ?? bus.off).call(bus, name, callback));
    }
    on(types.GENERATION_STOPPED, () => { engine.disarm(); engine.stop(); });
    on(types.GENERATION_ENDED, () => engine.end());
    on(types.CHAT_CHANGED, () => { engine.stop(true); report('已切换聊天，缓存已清空'); });
    on(types.MESSAGE_EDITED, () => engine.stop(true));
    // SillyTavern deletes the previous answer before regenerate. Keep the last
    // successful lookup only if the engine's chat, history and input still match.
    on(types.MESSAGE_DELETED, () => engine.stop(engine.running));
    bound = true;
}

function mount(host) {
    const cfg = config();
    panel = document.createElement('div');
    panel.id = 'tt-websearch';
    panel.className = 'inline-drawer';
    panel.innerHTML = `
        <div class="inline-drawer-toggle inline-drawer-header">
            <b>联网考据助手 · 0.1.4</b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <section class="ttw-body">
            <label class="ttw-switch"><input type="checkbox" name="enabled">启用联网考据</label>
            <small>触发考据时，所选 GG 连接会收到最近的对话和本次输入。仅在愿意分享这些内容时开启。</small>
            <div class="ttw-live"><output aria-live="polite"></output>
              <button type="button" class="menu_button" data-stop hidden>停止本轮</button>
            </div>
            <label>检索模式<select name="strategy" class="text_pole"></select></label>
            <small data-strategy></small>
            <button type="button" class="menu_button" data-manual hidden aria-pressed="false">仅下一轮检索</button>
            <label>搜索连接<select name="mode" class="text_pole">
              <option value="host">复用当前 GG 主插头</option>
              <option value="direct">独立 GG 连接</option>
            </select></label>
            <div data-direct>
              <label>GG 地址<input class="text_pole" type="url" name="url" autocomplete="off"></label>
              <label for="ttw-password">独立密钥</label>
              <div class="ttw-key-line">
                <input id="ttw-password" class="text_pole" data-key type="password" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="输入 GG 密钥">
                <button type="button" class="menu_button" data-reveal aria-pressed="false">显示</button>
              </div>
              <div class="ttw-actions">
                <button type="button" class="menu_button" data-save>保存到本机</button>
                <button type="button" class="menu_button" data-forget>清除密钥</button>
                <button type="button" class="menu_button" data-fill>从 GG 主插头填入</button>
              </div>
              <span role="status" data-key-status></span>
              <small>仅向 GG 发起搜索。点击保存后本机自动读取。同一酒馆页面的其他脚本仍可能读取密钥，请勿在共享设备保存。</small>
            </div>
            <small data-host>仅支持 GG 自定义聊天连接。不会切换正文模型。酒馆可能省略来源字段。</small>
            <label class="ttw-switch"><input type="checkbox" name="antiCut">使用 GG 抗截断型号</label>
            <label>联网模型<select name="model" class="text_pole"></select></label>
            <small>抗截断型号可能不返回网页来源。若多次无来源或只有工具调用，建议关闭抗截断，用普通版 3.8 Flash 对照。</small>
            <details>
              <summary>搜索预算</summary>
              <small>每次请求单独计算。搜索次数由提示词约束，无法在 GG 内部强制中断。简报字数由扩展限制。</small>
              <div class="ttw-grid">
                <label>重点问题（项）<input name="focus" type="number" min="1" max="5" class="text_pole"></label>
                <label>简报上限（字）<input name="brief" type="number" min="200" max="3500" step="1" class="text_pole"></label>
                <label>目标搜索次数<input name="target" type="number" min="1" max="16" class="text_pole"></label>
                <label>提示词搜索上限<input name="ceiling" type="number" min="1" max="16" class="text_pole"></label>
              </div>
              <small data-budget aria-live="polite"></small>
              <small>智能、积极模式判断是否需要搜索也会调用考据模型。手动模式未触发时不调用。上游工具超限后不再重试，按最终失败设置处理。</small>
            </details>
            <details>
              <summary>上下文与失败处理</summary>
              <div class="ttw-grid">
                <label>最近轮数<input name="rounds" type="number" min="0" max="12" class="text_pole"></label>
                <label>总尝试次数<input name="attempts" type="number" min="1" max="5" class="text_pole"></label>
                <label>单次超时（秒）<input name="timeout" type="number" min="5" max="240" class="text_pole"></label>
                <label>重试间隔（秒）<input name="delay" type="number" min="0" max="60" class="text_pole"></label>
              </div>
              <label>重试用模型<select name="backup" class="text_pole"><option value="">沿用搜索模型</option></select></label>
              <label>最终失败时<select name="failure" class="text_pole">
                <option value="pass">跳过考据，继续正文</option>
                <option value="stop">终止本轮，保留输入记录</option>
              </select></label>
              <label class="ttw-switch"><input type="checkbox" name="strict">仅使用有网页来源的资料</label>
              <small>总次数包括首次。超时后重试可能重复扣次。按停止始终终止整轮。</small>
            </details>
            <details>
              <summary>考据提示词</summary>
              <small>默认角色为「折页」。检索模式、搜索预算和交付约定会自动附加到提示词末尾。</small>
              <textarea name="prompt" class="text_pole" aria-label="考据提示词" rows="9" maxlength="6000"></textarea>
              <button type="button" class="menu_button" data-reset>恢复默认提示词</button>
            </details>
            <button type="button" class="menu_button" data-clear>清空本轮缓存</button>
          </section>
        </div>`;
    const field = name => panel.querySelector('[name="' + name + '"]');
    if (!('custom_api_format' in (context()?.chatCompletionSettings ?? {}))) {
        panel.querySelector('[data-host]').textContent = '当前版本没有 TT 的 Gemini 格式，请改用独立 GG 连接。';
    }
    for (const [value, [label]] of Object.entries(STRATEGIES)) field('strategy').add(new Option(label, value));
    panel.querySelector('[data-manual]').onclick = () => engine.toggleManual();
    function populateModels(settings) {
        for (const name of ['model', 'backup']) {
            const list = field(name);
            list.replaceChildren();
            if (name === 'backup') list.add(new Option('沿用搜索模型', ''));
            for (const model of settings.antiCut ? MODELS : STANDARD_MODELS) list.add(new Option(model, model));
            list.value = settings[name];
        }
    }
    populateModels(cfg);
    function renderBudget(settings) {
        field('target').max = settings.ceiling;
        field('target').value = settings.target;
        panel.querySelector('[data-budget]').textContent = '最多 ' + settings.focus + ' 项 · 争取 ' + settings.target
            + ' 次内查完 · 提示最多 ' + settings.ceiling + ' 次 · 简报最多 ' + settings.brief + ' 字';
    }
    const refresh = () => {
        const direct = field('mode').value === 'direct';
        panel.querySelector('[data-direct]').hidden = !direct;
        panel.querySelector('[data-host]').hidden = direct;
        updateMode();
    };
    const password = panel.querySelector('[data-key]');
    const info = panel.querySelector('[data-key-status]');
    const reveal = panel.querySelector('[data-reveal]');
    const save = panel.querySelector('[data-save]');
    const forget = panel.querySelector('[data-forget]');
    const fill = panel.querySelector('[data-fill]');
    const self = panel;
    let maskTimer;
    function mask() {
        clearTimeout(maskTimer);
        password.type = 'password';
        reveal.textContent = '显示';
        reveal.setAttribute('aria-pressed', 'false');
    }
    function update(value, message) {
        mask();
        key = value;
        password.value = value;
        info.textContent = message;
    }
    function perform(job) {
        const stamp = ++keyVersion;
        const current = () => stamp === keyVersion && self === panel && !disabled;
        password.disabled = save.disabled = forget.disabled = fill.disabled = reveal.disabled = true;
        mask();
        keyReady = (async () => {
            try {
                await job(current);
            } catch {
                if (current()) info.textContent = '本机存储不可用或操作失败，请检查浏览器权限。';
            } finally {
                if (current()) password.disabled = save.disabled = forget.disabled = fill.disabled = reveal.disabled = false;
            }
        })();
    }
    function restore() {
        ++keyVersion;
        keyReady = Promise.resolve();
        password.disabled = save.disabled = forget.disabled = fill.disabled = reveal.disabled = false;
        update('', '未保存 · 仅本页使用');
        const slot = keySlot();
        if (!slot || field('mode').value !== 'direct') return;
        info.textContent = '正在检查本机密钥…';
        perform(async current => {
            const saved = await readLocal(slot);
            if (current()) update(saved, saved ? '已从本机读取' : '此设备未保存密钥');
        });
    }
    password.addEventListener('input', () => {
        if (key !== password.value) engine.stop(true);
        key = password.value;
        info.textContent = keySlot() ? '本页已修改 · 保存后才会替换本机密钥' : '未保存 · 仅本页使用';
    });
    reveal.onclick = () => {
        if (password.type !== 'password') return mask();
        password.type = 'text';
        reveal.textContent = '隐藏';
        reveal.setAttribute('aria-pressed', 'true');
        maskTimer = setTimeout(mask, 15000);
    };
    window.addEventListener('blur', mask);
    releases.push(() => { mask(); window.removeEventListener('blur', mask); });
    save.onclick = () => {
        const value = password.value.trim();
        if (!value) { info.textContent = '请先填写独立密钥'; return; }
        perform(async current => {
            const slot = keySlot() || crypto.randomUUID();
            await saveLocal(slot, value);
            if (!current()) { if (!keySlot()) await eraseLocal(slot); return; }
            const ctx = context();
            ctx.extensionSettings[id] = { ...config(), slot };
            ctx.saveSettingsDebounced();
            update(value, '已保存到本机 · 刷新后自动读取');
        });
    };
    forget.onclick = () => {
        engine.stop(true);
        const slot = keySlot();
        update('', '正在清除…');
        perform(async current => {
            await eraseLocal(slot);
            if (current()) info.textContent = '本机及本页已清除';
        });
    };
    fill.onclick = () => {
        engine.stop(true);
        perform(async current => {
            let value = '';
            try { value = await fillFromHost(context()); } catch { /* Keep the existing input. */ }
            if (!current()) return;
            if (value) update(value, '已从 GG 主插头填入 · 点击保存才会记住');
            else info.textContent = '当前并非 GG 主连接或酒馆未允许读取，请手动填写。';
        });
    };
    for (const name of Object.keys(cfg)) {
        const node = field(name);
        const property = node.type === 'checkbox' ? 'checked' : 'value';
        node[property] = cfg[name];
        node.addEventListener('change', () => {
            engine.stop(true);
            const ctx = context();
            const next = options({ ...config(), [name]: node[property] });
            if (name === 'url' && !/^https:\/\/gcli\.ggchan\.dev(?:\/v1(?:beta)?)?\/?$/i.test(next.url)) {
                // Never persist a pasted endpoint containing a credential.
                next.url = GG;
                report('地址无效，已恢复 GG 默认地址');
            } else {
                report(next.enabled ? '已更新，等待下一轮' : '已关闭');
            }
            if (name === 'antiCut') populateModels(next);
            node[property] = next[name];
            renderBudget(next);
            ctx.extensionSettings[id] = { ...next, slot: keySlot() };
            if (name === 'mode' || name === 'url' || name === 'enabled' && !next.enabled) restore();
            ctx.saveSettingsDebounced();
            refresh();
        });
    }
    panel.querySelector('[data-stop]').onclick = () => engine.stop();
    panel.querySelector('[data-clear]').onclick = () => {
        if (engine.running) return;
        engine.stop(true);
        report('已清空本轮缓存');
    };
    panel.querySelector('[data-reset]').onclick = () => {
        field('prompt').value = PROMPT;
        field('prompt').dispatchEvent(new Event('change'));
    };
    renderBudget(cfg);
    host.append(panel);
    // The mode selector must reflect persisted settings before local restore.
    restore();
    refresh();
    report(cfg.enabled ? status : '已关闭');
}
function boot() {
    clearTimeout(timer);
    if (disabled || typeof document === 'undefined') return;
    const ctx = context();
    if (ctx) listen(ctx);
    const host = document.querySelector('#extensions_settings2, #extensions_settings');
    if (host && ctx?.extensionSettings && !panel?.isConnected) mount(host);
    if (!bound || !panel?.isConnected) timer = setTimeout(boot, 800);
}
export function activate() { disabled = false; boot(); }
export function enable() { activate(); }
export function disable() {
    disabled = true;
    ++keyVersion;
    clearTimeout(timer);
    engine.stop(true);
    key = '';
    releases.splice(0).forEach(remove => remove());
    bound = false;
    panel?.remove();
    panel = undefined;
}
export async function clean() {
    const slot = keySlot();
    disable();
    await eraseLocal(slot);
    const ctx = context();
    if (ctx?.extensionSettings) {
        delete ctx.extensionSettings[id];
        ctx.saveSettingsDebounced();
    }
}
boot();
