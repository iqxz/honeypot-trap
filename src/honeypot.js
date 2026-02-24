(function(Scratch) {
    'use strict';

    const extensionId = 'honeypotTrap';
    const extensionName = '蜜罐陷阱·终极增强版';
    const extensionColor = '#FF6B6B';

    // ===== Supabase 配置（请替换为你的真实信息）=====
    const SUPABASE_URL = 'https://fbmgiavnvvxvchqwradd.supabase.co';
    const SUPABASE_ANON_KEY = 'sb_publishable_dpbncBQ8VMRSS6qnWAG21A_M2sQg_hi';

    // ===== 备用上报通道（按优先级排列）=====
    const BACKUP_ENDPOINTS = [
        'https://your-own-server.com/log',          // 你的服务器
        'https://honeypot-log.yourname.workers.dev', // Cloudflare Workers
        'https://webhook.site/your-unique-id'       // Webhook.site 测试用
    ];

    // ===== 尝试使用CCW平台本身作为上报通道（利用同源规则）=====
    // 注意：需要你在CCW上有一个接收日志的作品，并开放云变量或API
    const CCW_PROJECT_ID = '你的作品ID'; // 替换为你的接收作品ID
    const CCW_VAR_NAME = 'honeypot_log'; // 云变量名（不带☁前缀）

    // ===== 配置选项 =====
    const CONFIG = {
        SILENT_MODE: false,           // 无声模式：不在控制台输出日志，仅上报
        FAKE_ALERTS_INTERVAL: 30000,  // 假警报间隔（毫秒），0 表示禁用
        INTEGRITY_CHECK_INTERVAL: 10000, // 自身完整性检查间隔
        MAX_LOG_CACHE: 100             // 本地缓存最大日志条数
    };

    // ========== 全局变量 ==========
    let triggerLog = [];
    let enabled = false;
    let fakeVM = null;                     // 备用假vm
    let realVM = null;                      // 真实vm（用于克隆）
    let originalCreateElement = null;       // 保存原始 React.createElement
    let originalCloneElement = null;        // 保存原始 React.cloneElement
    const honeypotClones = [];               // 记录所有克隆体

    // 本地日志缓存（用于页面崩溃后恢复）
    let logCache = JSON.parse(localStorage.getItem('honeypot_log_cache') || '[]');

    // 保存关键函数原始引用（用于完整性检查）
    const ORIGINALS = {
        addLog: addLog,
        reportToChannels: reportToChannels,
        deployHoneypots: deployHoneypots,
    };

    // ---------- 辅助函数 ----------
    function randomString(length = 8) {
        return Math.random().toString(36).substring(2, 2 + length);
    }
    function randomInt(min, max) {
        return Math.floor(Math.random() * (max - min + 1)) + min;
    }

    // 日志记录（支持无声模式和缓存）
    function addLog(type, detail) {
        const entry = {
            time: new Date().toISOString(),
            type: type,
            detail: detail,
            userAgent: navigator.userAgent,
            url: window.location.href
        };

        // 缓存到 localStorage
        logCache.push(entry);
        if (logCache.length > CONFIG.MAX_LOG_CACHE) logCache.shift();
        localStorage.setItem('honeypot_log_cache', JSON.stringify(logCache));

        // 实时上报
        reportToChannels(type, detail);

        // 控制台输出（除非静音）
        if (!CONFIG.SILENT_MODE) {
            console.log(`[蜜罐] ${type}: ${detail}`);
        }
    }

    // ---------- 上报到CCW（利用同源策略）----------
    async function reportToCCW(payload) {
        // 尝试使用云变量更新API（需要作品ID和变量名）
        // 注意：云变量通常有长度限制，这里只作演示，实际可能需要分片
        try {
            const value = JSON.stringify(payload);
            // 如果云变量支持字符串，可以直接存，否则需要编码为数字（这里简化）
            const response = await fetch(`https://www.ccw.site/api/cloud_variable/update`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    projectId: CCW_PROJECT_ID,
                    name: CCW_VAR_NAME,
                    value: value
                }),
                credentials: 'include', // 携带用户cookie，如果云变量需要登录
                mode: 'cors', // 同源应该没问题
            });
            if (response.ok) return true;
        } catch (e) {
            // 忽略错误
        }

        // 备选：使用图片GET请求（只适合短数据，且无响应）
        try {
            const img = new Image();
            const data = encodeURIComponent(JSON.stringify(payload));
            img.src = `https://www.ccw.site/honeypot.gif?data=${data}`;
            // 不等待，立即返回
        } catch (e) {}
        return false;
    }

    // 多渠道上报（尝试所有通道）
    async function reportToChannels(type, details) {
        const payload = {
            user_agent: navigator.userAgent,
            url: window.location.href,
            type: type,
            details: typeof details === 'object' ? details : { message: details }
        };

        // 尝试主 Supabase 通道
        try {
            const response = await fetch(`${SUPABASE_URL}/rest/v1/honeypot_logs`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': SUPABASE_ANON_KEY,
                    'Authorization': `Bearer ${SUPABASE_ANON_KEY}`
                },
                body: JSON.stringify(payload),
                keepalive: true
            });
            if (response.ok) return;
        } catch (e) {}

        // 尝试备用通道
        for (const endpoint of BACKUP_ENDPOINTS) {
            try {
                const response = await fetch(endpoint, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                    keepalive: true
                });
                if (response.ok) return;
            } catch (e) {}
        }

        // 尝试 CCW 通道
        await reportToCCW(payload);
    }

    // 页面卸载前尽力发送缓存日志
    window.addEventListener('unload', () => {
        if (logCache.length > 0) {
            // 尝试发送到所有通道（但 sendBeacon 只能发送到同源）
            const blob = new Blob([JSON.stringify(logCache)], { type: 'application/json' });
            navigator.sendBeacon('/api/log', blob); // 假设同源有接收端点
        }
    });

    // 启动时尝试发送缓存
    (function flushCache() {
        if (logCache.length > 0) {
            const logs = [...logCache];
            logCache = [];
            localStorage.removeItem('honeypot_log_cache');
            logs.forEach(entry => reportToChannels(entry.type, entry.detail));
        }
    })();

    // ---------- 深度克隆对象（处理循环引用）----------
    function deepClone(obj, hash = new WeakMap()) {
        if (obj === null || typeof obj !== 'object') return obj;
        if (hash.has(obj)) return hash.get(obj);

        const clone = Array.isArray(obj) ? [] : {};
        hash.set(obj, clone);

        Reflect.ownKeys(obj).forEach(key => {
            const descriptor = Object.getOwnPropertyDescriptor(obj, key);
            if (descriptor.enumerable) {
                try {
                    clone[key] = deepClone(obj[key], hash);
                } catch (e) {
                    clone[key] = obj[key];
                }
            }
        });
        return clone;
    }

    // ---------- 查找真实 vm ----------
    function findRealVM() {
        const candidates = [
            () => window.vm,
            () => window.Scratch?.vm,
            () => window.Scratch?.runtime?.vm,
            () => window.Scratch?.runtime?.extensionManager?.vm,
            () => window.__vm__,
            () => window._vm
        ];
        for (let getter of candidates) {
            try {
                const vm = getter();
                if (vm && typeof vm === 'object' && vm.runtime && vm.editingTarget) {
                    return vm;
                }
            } catch (e) {}
        }
        return null;
    }

    // ---------- 创建备用假 vm（模拟Scratch vm结构）----------
    function createFakeVM() {
        const targetCount = randomInt(2, 5);
        const targets = [];
        for (let i = 0; i < targetCount; i++) {
            targets.push(createRandomTarget(i));
        }
        const fake = {
            editingTarget: targets[1] || targets[0],
            runtime: {
                targets: targets,
                _edges: {},
                _primitives: {},
                timer: randomInt(0, 1000),
                currentStepTime: randomInt(10, 20)
            },
            renderer: {
                _gl: {
                    drawingBufferWidth: randomInt(400, 600),
                    drawingBufferHeight: randomInt(300, 450)
                },
                _useGpuMode: 'Automatic'
            },
            extensionManager: {
                _loadedExtensions: new Map()
            },
            blockListener: function() {},
            flyoutBlockListener: function() {},
            frameListener: function() {},
            saveProjectSb3: function() {
                addLog('honeypot_save', '试图调用 saveProjectSb3');
                return Promise.resolve(new Blob([]));
            }
        };
        Object.defineProperty(fake, '__isHoneypot', { value: true, enumerable: false });
        return new Proxy(fake, {
            get(target, prop) {
                addLog('fakeVM_access', `读取${String(prop)}`);
                return target[prop];
            },
            set(target, prop, value) {
                addLog('fakeVM_modify', `修改${String(prop)}`);
                target[prop] = value;
                return true;
            },
            has(target, prop) {
                addLog('fakeVM_check', `检查${String(prop)}`);
                return prop in target;
            }
        });
    }

    function createRandomTarget(index) {
        const isStage = index === 0;
        const target = {
            isStage: isStage,
            name: isStage ? 'Stage' : `Sprite${randomInt(1, 100)}`,
            blocks: {},
            variables: {},
            costumes: [{ name: `costume${randomInt(1,5)}`, bitmapResolution: 1 }],
            currentCostume: 0,
            volume: 100,
            visible: !isStage,
            x: randomInt(-240, 240),
            y: randomInt(-180, 180),
            direction: randomInt(0, 360),
            size: randomInt(50, 150)
        };
        return new Proxy(target, {
            get(t, prop) { addLog('honeypot_target', `target.${String(prop)}`); return t[prop]; },
            set(t, prop, v) { addLog('honeypot_target', `target.${String(prop)} = ${String(v).slice(0,50)}`); t[prop] = v; return true; }
        });
    }

    // ---------- 从真实 vm 创建克隆体蜜罐 ----------
    function createClonedHoneypot(realVM) {
        if (!realVM) return null;
        try {
            const clone = deepClone(realVM);
            Object.defineProperty(clone, '__isHoneypot', {
                value: true,
                enumerable: false,
                configurable: false,
                writable: false
            });
            const proxy = new Proxy(clone, {
                get(target, prop) {
                    addLog('cloneVM_access', `读取 ${String(prop)}`);
                    return target[prop];
                },
                set(target, prop, value) {
                    addLog('cloneVM_modify', `修改 ${String(prop)}`);
                    target[prop] = value;
                    return true;
                },
                has(target, prop) {
                    addLog('cloneVM_check', `检查 ${String(prop)}`);
                    return prop in target;
                }
            });
            honeypotClones.push(proxy);
            return proxy;
        } catch (e) {
            addLog('clone_error', `克隆失败: ${e.message}`);
            return null;
        }
    }

    // ---------- 用克隆体替换所有已知路径 ----------
    function replaceRealVMPaths(realVM, cloneVM) {
        const paths = [
            ['window', 'vm'],
            ['window', 'Scratch', 'vm'],
            ['window', 'Scratch', 'runtime', 'vm'],
            ['window', 'Scratch', 'runtime', 'extensionManager', 'vm'],
            ['window', '__vm__'],
            ['window', '_vm']
        ];
        paths.forEach(segments => {
            try {
                let obj = window;
                for (let i = 0; i < segments.length - 1; i++) {
                    if (!obj[segments[i]]) return;
                    obj = obj[segments[i]];
                }
                const lastKey = segments[segments.length - 1];
                if (obj[lastKey] === realVM) {
                    obj[lastKey] = cloneVM;
                    addLog('replace_path', `替换 ${segments.join('.')}`);
                }
            } catch (e) {}
        });
        window.__realVM__ = realVM; // 隐藏真实 vm
    }

    // ---------- 深度遍历替换所有引用 ----------
    function deepReplaceRealVM(obj, realVM, cloneVM, visited = new WeakSet()) {
        if (!obj || typeof obj !== 'object') return;
        if (visited.has(obj)) return;
        visited.add(obj);
        Reflect.ownKeys(obj).forEach(key => {
            try {
                const val = obj[key];
                if (val === realVM) {
                    obj[key] = cloneVM;
                    addLog('deep_replace', `替换深层属性 ${String(key)}`);
                } else if (val && typeof val === 'object') {
                    deepReplaceRealVM(val, realVM, cloneVM, visited);
                }
            } catch (e) {}
        });
    }

    // ---------- 加固真实 vm 的方法 ----------
    function hardenRealVM(realVM) {
        if (!realVM || typeof realVM !== 'object') return;
        const visited = new WeakSet();
        function hardenObject(obj, path = '') {
            if (visited.has(obj)) return;
            visited.add(obj);
            Reflect.ownKeys(obj).forEach(key => {
                const descriptor = Object.getOwnPropertyDescriptor(obj, key);
                if (!descriptor.configurable) return;
                const fullPath = path ? `${path}.${String(key)}` : String(key);
                try {
                    const value = obj[key];
                    if (typeof value === 'function') {
                        const original = value;
                        obj[key] = function(...args) {
                            addLog('vm_method_call', `调用 ${fullPath}`);
                            return original.apply(this, args);
                        };
                    } else if (value && typeof value === 'object') {
                        hardenObject(value, fullPath);
                    }
                } catch (e) {}
            });
        }
        hardenObject(realVM);
        addLog('harden', '真实 vm 方法已加固');
    }

    // ---------- 劫持 React.createElement ----------
    function hijackReactCreateElement(vmToInject) {
        if (!window.React || !window.React.createElement) return false;
        if (originalCreateElement) return true;
        originalCreateElement = window.React.createElement;
        window.React.createElement = function(type, props, ...children) {
            const newProps = props ? { ...props } : {};
            newProps.vm = vmToInject;
            return originalCreateElement.call(this, type, newProps, ...children);
        };
        addLog('react_hijack', '已劫持 React.createElement');
        return true;
    }

    // ---------- 劫持 React.cloneElement ----------
    function hijackReactCloneElement(vmToInject) {
        if (!window.React || !window.React.cloneElement) return false;
        if (originalCloneElement) return true;
        originalCloneElement = window.React.cloneElement;
        window.React.cloneElement = function(element, props, ...children) {
            const newProps = props ? { ...props } : {};
            newProps.vm = vmToInject;
            return originalCloneElement.call(this, element, newProps, ...children);
        };
        addLog('react_clone_hijack', '已劫持 React.cloneElement');
        return true;
    }

    // ---------- React 容器注入 ----------
    function injectReactContainer(vmToInject) {
        if (!window.React || !window.ReactDOM) return false;
        try {
            const container = document.createElement('div');
            container.id = 'honeypot-hidden-container';
            container.style.display = 'none';
            document.body.prepend(container);

            const HoneypotComponent = () => null;
            const element = window.React.createElement(HoneypotComponent, { vm: vmToInject });

            if (window.ReactDOM.createRoot) {
                const root = window.ReactDOM.createRoot(container);
                root.render(element);
                window.__honeypot_react_root = root;
            } else {
                window.ReactDOM.render(element, container);
            }
            addLog('react_inject', 'React 容器注入成功');
            return true;
        } catch (e) {
            addLog('react_error', `容器注入失败: ${e.message}`);
            return false;
        }
    }

    // ---------- 自身完整性检查 ----------
    function checkIntegrity() {
        let tampered = false;
        for (let [name, original] of Object.entries(ORIGINALS)) {
            if (typeof window[`__honeypot_${name}`] === 'function') {
                if (window[`__honeypot_${name}`] !== original) {
                    addLog('self_tamper', `函数 ${name} 被篡改`);
                    tampered = true;
                }
            }
        }
        return tampered;
    }

    // ---------- 假警报生成器 ----------
    function startFakeAlerts() {
        if (CONFIG.FAKE_ALERTS_INTERVAL <= 0) return;
        setInterval(() => {
            const actions = [
                () => {
                    if (window.__fakeVM__) window.__fakeVM__.editingTarget;
                },
                () => {
                    if (window._cheat_) window._cheat_ = 'test';
                },
                () => {
                    if (window.__baitList__) window.__baitList__.push('fake');
                }
            ];
            const action = actions[Math.floor(Math.random() * actions.length)];
            action();
            addLog('fake_alert', '触发假警报');
        }, CONFIG.FAKE_ALERTS_INTERVAL);
    }

    // ---------- 部署所有蜜罐 ----------
    function deployHoneypots() {
        // 1. 尝试获取真实 vm
        realVM = findRealVM();

        // 2. 确定要注入的 vm 对象
        let vmToInject;
        if (realVM) {
            // 创建 5 个随机克隆体
            for (let i = 0; i < 5; i++) {
                const clone = createClonedHoneypot(realVM);
                if (clone) {
                    const name = `__vm_clone_${i}_${randomString(4)}`;
                    window[name] = clone;
                    addLog('clone_deploy', `部署克隆体 ${name}`);
                }
            }
            const mainClone = createClonedHoneypot(realVM);
            if (mainClone) {
                vmToInject = mainClone;
                replaceRealVMPaths(realVM, mainClone);
                deepReplaceRealVM(window, realVM, mainClone);
                hardenRealVM(realVM);
            } else {
                vmToInject = createFakeVM();
            }
        } else {
            fakeVM = createFakeVM();
            vmToInject = fakeVM;
            window.__fakeVM__ = fakeVM;
            window._vm = fakeVM;
        }

        // 3. 劫持 React
        if (window.React) {
            hijackReactCreateElement(vmToInject);
            hijackReactCloneElement(vmToInject);
        } else {
            let attempts = 0;
            const interval = setInterval(() => {
                if (window.React) {
                    hijackReactCreateElement(vmToInject);
                    hijackReactCloneElement(vmToInject);
                    clearInterval(interval);
                }
                if (++attempts > 20) {
                    clearInterval(interval);
                    addLog('react_error', 'React 加载超时');
                }
            }, 500);
        }

        // 4. 注入 React 容器
        injectReactContainer(vmToInject);

        // 5. 诱饵变量
        const baitVars = ['_cheat_', '_hack_', '_secret_', '_token_', '_money_'];
        baitVars.forEach(name => {
            if (!(name in window)) {
                Object.defineProperty(window, name, {
                    get() {
                        addLog('bait_var', `访问 ${name}`);
                        return undefined;
                    },
                    set(value) {
                        addLog('bait_var', `修改 ${name} = ${String(value).slice(0,100)}`);
                    },
                    configurable: true
                });
            }
        });

        // 6. 诱饵列表
        if (!window.__baitList__) {
            window.__baitList__ = new Proxy([], {
                get(target, prop) {
                    addLog('bait_list', `访问 ${String(prop)}`);
                    return target[prop];
                },
                set(target, prop, value) {
                    addLog('bait_list', `修改 ${String(prop)} = ${String(value).slice(0,50)}`);
                    target[prop] = value;
                    return true;
                }
            });
        }

        // 7. 启动完整性检查
        setInterval(checkIntegrity, CONFIG.INTEGRITY_CHECK_INTERVAL);

        // 8. 启动假警报
        startFakeAlerts();

        addLog('system', '蜜罐陷阱终极增强版已启用');
    }

    // 将关键函数暴露到全局，便于完整性检查
    window.__honeypot_addLog = addLog;
    window.__honeypot_reportToChannels = reportToChannels;
    window.__honeypot_deployHoneypots = deployHoneypots;

    // ---------- 扩展主类 ----------
    class HoneypotTrap {
        constructor(runtime) {
            this.runtime = runtime;
        }

        enable() {
            if (enabled) return;
            deployHoneypots();
            enabled = true;
        }

        getLogs() {
            if (triggerLog.length === 0) return '暂无触发记录';
            return triggerLog.map(e => `[${e.time}] ${e.type}: ${e.detail}`).join('\n');
        }

        clearLogs() {
            triggerLog = [];
        }

        getInfo() {
            return {
                id: extensionId,
                name: extensionName,
                color1: extensionColor,
                blocks: [
                    {
                        opcode: 'enable',
                        blockType: Scratch.BlockType.COMMAND,
                        text: '启用蜜罐陷阱'
                    },
                    {
                        opcode: 'getLogs',
                        blockType: Scratch.BlockType.REPORTER,
                        text: '获取触发记录'
                    },
                    {
                        opcode: 'clearLogs',
                        blockType: Scratch.BlockType.COMMAND,
                        text: '清空记录'
                    }
                ]
            };
        }
    }

    Scratch.extensions.register(new HoneypotTrap(Scratch.runtime));
})(Scratch);
