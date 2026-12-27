import { GG, MODELS, PROMPT, options, createEngine } from './engine.js';

const id = 'ttWebSearch';
const context = () => globalThis.SillyTavern?.getContext?.();
const config = () => options(context()?.extensionSettings?.[id]);
let key = '';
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
const engine = createEngine({
    getContext: context, getOptions: config, getKey: () => key, notify: report,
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
    on(types.GENERATION_STOPPED, () => engine.stop());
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
            <b>联网考据助手</b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <section class="ttw-body">
            <label class="ttw-switch"><input type="checkbox" name="enabled">每轮正文前联网考据</label>
            <small>启用后，所选 GG 连接会收到最近的对话和本次输入。仅在愿意分享这些内容时开启。</small>
            <div class="ttw-live"><output aria-live="polite"></output>
              <button type="button" class="menu_button" data-stop hidden>停止本轮</button>
            </div>
            <label>搜索连接<select name="mode" class="text_pole">
              <option value="host">复用当前 GG 主插头</option>
              <option value="direct">独立 GG 连接</option>
            </select></label>
            <div data-direct>
              <label>GG 地址<input class="text_pole" type="url" name="url" autocomplete="off"></label>
              <label>独立密钥 · 本页临时使用<input class="text_pole" data-key type="password" autocomplete="off" placeholder="刷新后需要重新填写"></label>
              <small>只发送到 gcli.ggchan.dev。浏览器跨域限制可能阻止直连。</small>
            </div>
            <small data-host>仅支持 GG 自定义聊天连接。不会切换正文模型。酒馆可能省略来源字段。</small>
            <label>联网模型<select name="model" class="text_pole"></select></label>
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
    for (const model of MODELS) {
        for (const name of ['model', 'backup']) field(name).add(new Option(model, model));
    }
    const refresh = () => {
        const direct = field('mode').value === 'direct';
        panel.querySelector('[data-direct]').hidden = !direct;
        panel.querySelector('[data-host]').hidden = direct;
        panel.querySelector('[data-clear]').disabled = engine.running;
    };
    const password = panel.querySelector('[data-key]');
    password.value = key;
    password.addEventListener('input', () => {
        if (key !== password.value) engine.stop(true);
        key = password.value;
    });
    for (const name of Object.keys(cfg)) {
        const node = field(name);
        const property = node.type === 'checkbox' ? 'checked' : 'value';
        node[property] = cfg[name];
        node.addEventListener('change', () => {
            engine.stop(true);
            const ctx = context();
            const next = options({ ...config(), [name]: node[property] });
            if (name === 'url' || name === 'mode' || !next.enabled && name === 'enabled') {
                key = '';
                password.value = '';
            }
            if (name === 'url' && !/^https:\/\/gcli\.ggchan\.dev(?:\/v1(?:beta)?)?\/?$/i.test(next.url)) {
                // Never persist a pasted endpoint containing a credential.
                next.url = GG;
                report('地址无效，已恢复 GG 默认地址并清空密钥');
            } else {
                report(next.enabled ? '已更新，等待下一轮' : '已关闭');
            }
            node[property] = next[name];
            ctx.extensionSettings[id] = next;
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
    host.append(panel);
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
    clearTimeout(timer);
    engine.stop(true);
    key = '';
    releases.splice(0).forEach(remove => remove());
    bound = false;
    panel?.remove();
    panel = undefined;
}
export function clean() {
    disable();
    const ctx = context();
    if (ctx?.extensionSettings) {
        delete ctx.extensionSettings[id];
        ctx.saveSettingsDebounced();
    }
}
boot();
