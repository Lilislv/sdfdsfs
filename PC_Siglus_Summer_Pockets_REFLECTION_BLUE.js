// ==UserScript==
// @name         Summer Pockets REFLECTION BLUE
// @version      2.2.0
// @author       Antigravity
// @description  PC (Key / VisualArts SiglusEngine) — dialogue (0x1ddf70) + name (0x1e0c20) + choices (0x1e2bb0) + msg_back ring buffer (0x1cfba0)
// ==/UserScript==

'use strict';

const VERSION = '2.2.0';
const sendText = trans.send(text => text, '200+');

const DEDUPE_MS = 2000;
const PAIR_DELAY_MS = 45;
const RING_FALLBACK_DELAY_MS = 100;
const CHOICE_SETTLE_MS = 120;
const CHOICE_DEDUPE_MS = 15000;

const MSG_TEXT_OFF = 0x134;
const NAME_TEXT_OFF = 0x60;

const MSGBACK_MAX_OFF = 0x108;
const MSGBACK_VEC_OFF = 0x10c;
const MSGBACK_CNT_OFF = 0x118;
const MSGBACK_LAST_IDX_OFF = 0x120;
const MSGBACK_STRIDE = 0x2e60;

const recentSent = new Map();
const recentDialogueRaw = new Map();

const EF_CHARACTER_LINES = {
    ef_character01: [
        'ずっと昔',
        '小さな頃',
        '永遠みたいな夏を、駆け回っていた',
        '家族と',
        '友達と',
        'どんなに遊んでもやることは尽きなくて',
        '太陽はそんな毎日を、まぶしく照らし続けてくれた',
        'いつの間にか、そんな思い出は記憶の彼方へ',
        'ただ、あの日、まぶたに感じたまぶしさだけは、覚えている',
        'あのまぶしさを探して、僕は飛んでいた',
        '小さな羽で、大きな海をわたろうとしていた',
        'かなたに、小さな影が見えた',
        '海のうえに、ぼんやりと浮かぶ影',
        'あぁ',
        '目指した場所は、もう少し',
        'もう少しで、たどりつける',
        'あの夏に'
    ],
    ef_character02: [
        '僕は、ふと目を覚ます',
        '見渡す限りの草原だ',
        'そのまっただ中に僕は立っている',
        '声がした',
        '僕の影とは別の影法師が、僕の影のとなりに並んで揺れている',
        'あなたは？',
        'ここはどこなの？',
        '影法師さんが、僕の言葉に反応してかすかにゆれた',
        'あっち？',
        'あ、皆が遊んでる',
        'そうだ',
        '僕は遊びに来たんだ',
        '影法師さんも、一緒にいく？',
        '僕の影と影法師さんが手をつないだ',
        '僕達は、広い草原へと歩き出す'
    ],
    ef_character03: [
        'ひとしきり遊び回って、僕は汗をいっぱいかいていた',
        'その場に座りこんで、空を見上げる',
        '太陽はちょうど真上に浮かんでいる',
        '僕達はそのままそこに座り込んでいた',
        '少し眠くなってくる',
        '影法師さんはここにいる？',
        '少し休んだらまた遊ぼうね',
        'やわらかい感触が、僕の頭を優しくなでていく',
        '風なのか……',
        '影法師さんの手なのか……',
        'いつかこうして、誰かに頭を撫でてもらったっけ',
        '誰だったかな',
        'まだ……うまく、思い出せない……'
    ],
    ef_character04: [
        '僕はふと目を覚ます',
        '太陽が輝いている',
        '日差しをあびて、草木が金色に見えた',
        '僕の頭上は、影になっていて涼しい',
        '影法師さんが、そこにいた',
        '僕をお日様から守るように',
        'あのね、さっきまで、夢を見ていたよ',
        'とっても楽しい夢だった',
        'でももう思い出せない',
        '遠くから僕達を呼ぶ声が聞こえる',
        '一緒に遊ぼうよと',
        '行っていい？',
        'ありがとう',
        '行ってくるね',
        '思いっきり手を振りながら、走って行く'
    ],
    ef_character05: [
        '影法師さんの、背が伸びていた',
        'そっか、お日様が、西に傾いているから',
        '僕も大きくなりたいなぁ',
        '大きくなったら、さっきあきらめた木にも登れるようになるかな',
        '靴飛ばしだって、もっと遠くに飛ばせるようになるかな',
        'でも、大人が靴飛ばししているのを見たことがない',
        '大きくなったら、遊ばなくなるのかな',
        'きっと、もっと楽しいことが待っているんだね',
        'だから子供みたいに遊ばなくなるのかもしれない',
        '……あれ？',
        'さっきよりも、さらに影法師さんの背が高くなっている',
        'なんとなく、影の形がはっきりと見える',
        '僕は少し考える',
        'この人を、知っている気がする',
        '誰だったかな',
        'どうしても思い出せない',
        'まだ……、思い出せない'
    ],
    ef_character06: [
        '太陽は水平線の向こうに沈みはじめている',
        '広い草原には、僕と影法師さん、２つの影だけが、長くのびていた',
        'ねぇ、今度はあっちにいこう',
        'ねぇ',
        '手をひこうとするけど、影法師さんはそこから動かない',
        'そのとき、僕はきづいた',
        '影法師さんの姿はうっすらと消えかけている',
        'あたりが暗くなるにしたがって、影法師さんが、見えづらくなっていっている',
        '影法師さんも帰っちゃうの？',
        'そんなのやだ',
        '一緒にいよう',
        '影法師さんが何かを言いかける',
        'そのとき、ふっと、辺りが暗くなる',
        '水平線の向こうに、太陽が隠れてしまった',
        'かすかな光だけが残る薄い闇の中で、僕は叫ぶ',
        '待って――',
        'あなたは誰なんですか！',
        '行かないで！',
        'ねぇ！',
        'ぼんやりと見えていた影法師さんの姿は、完全に、夜の中に消えてしまった'
    ],
    ef_character07: [
        '夜がやってきた',
        '真っ暗な中を、風が通り過ぎていく',
        '草木がさざ波立つ音だけが聞こえる',
        'まるで、海のまっただ中にいるみたいだ',
        '唯一の灯りは、はるか頭上で輝くお月様だけ',
        '手を伸ばしてみる',
        '届くわけがない',
        '僕は悲しくなってきた',
        '悲しくて悲しくて',
        '涙がこぼれるのを止められない',
        'あの人が誰だったのか',
        '僕は思い出そうとしている',
        'だけど、思い出せそうで思い出せない',
        'そうだ',
        '僕も早く帰らないと',
        'でもどこに？',
        'どうやって？',
        '思い出せない',
        '帰る場所がわからない',
        '帰る道も分からない',
        '僕には、もう帰る家がなかった'
    ],
    ef_character08: [
        'ずっと昔',
        '小さな頃',
        '永遠みたいな夏を、駆け回っていた',
        '家族と',
        '友達と',
        'どんなに遊んでもやることは尽きなくて',
        '太陽はそんな毎日を、まぶしく照らし続けてくれた',
        'いつの間にか、そんな思い出は記憶の彼方へ',
        'ただ、あの日、まぶたに感じたまぶしさだけは、忘れなかった'
    ]
};

console.log('[SummerPocketsRB hook] version ' + VERSION);

function isJapanese(text) {
    return /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/u.test(text);
}

function isSafeText(s) {
    if (!s || s.length < 1) return false;
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff\ue000-\uf8ff\ufffd]/.test(s)) return false;
    const clean = s.replace(/[\r\n\t]/g, '');
    if (!clean) return false;
    if (/^[?？…―—・。、！？!「」『』（）()\s]+$/u.test(clean)) return /[?？…―—！？「」『』]/u.test(clean);
    if (!isJapanese(clean)) return false;
    const valid = clean.match(/[\u0020-\u007e\u2000-\u27ff\u3000-\u30ff\u4e00-\u9fff\uff01-\uff60]/g) || [];
    return valid.length >= clean.length * 0.8;
}

function readStdWstringRaw(address) {
    try {
        if (!address || address.isNull() || address.compare(ptr(0x10000)) < 0) return null;
        const len = address.add(0x10).readU32();
        const cap = address.add(0x14).readU32();
        if (cap < 7 || len > cap || cap > 8192 || len > 2000) return null;
        if (len === 0) return '';
        const dataPtr = cap > 7 ? address.readPointer() : address;
        if (!dataPtr || dataPtr.isNull() || dataPtr.compare(ptr(0x10000)) < 0) return null;
        return dataPtr.readUtf16String(len);
    } catch (_) {
        return null;
    }
}

function readStdWstring(address) {
    const s = readStdWstringRaw(address);
    if (s === null || s === '') return '';
    return isSafeText(s) ? s : '';
}

function cleanLine(raw) {
    if (!raw) return '';
    return raw
        .split(/\r?\n/)
        .map(s => s.trim())
        .filter(Boolean)
        .join('')
        .replace(/[ \t\u3000]{2,}/g, ' ')
        .trim();
}

function dedupeKey(text) {
    return text ? text.replace(/[\s\u3000]+/g, '') : '';
}

function pruneMap(map, ttl) {
    const now = Date.now();
    for (const [k, t] of map) {
        if (now - t > ttl) map.delete(k);
    }
}

function deliver(text, rawDialogue) {
    if (!text) return;
    const now = Date.now();
    const key = dedupeKey(text);
    const prev = recentSent.get(key) || 0;
    if (now - prev < DEDUPE_MS) return;

    recentSent.set(key, now);
    pruneMap(recentSent, DEDUPE_MS);

    if (rawDialogue) {
        recentDialogueRaw.set(dedupeKey(rawDialogue), now);
        pruneMap(recentDialogueRaw, 5000);
    }

    sendText(text);
}

(function attach() {
    const base = Process.enumerateModules()[0].base;

    let lastDialogue = '';
    let pendingDialogue = '';
    let dialogueChangedAt = 0;
    let pendingTimer = null;

    let activeSpeaker = '';
    let activeSpeakerAt = 0;

    function flushPending() {
        clearTimeout(pendingTimer);
        pendingTimer = null;
        if (!pendingDialogue) return;
        const dialogue = pendingDialogue;
        pendingDialogue = '';

        const isSpoken = /^[「『（(]/u.test(dialogue);
        const hasCurrentSpeaker = activeSpeaker && activeSpeakerAt >= dialogueChangedAt;
        if (isSpoken && hasCurrentSpeaker) {
            deliver(activeSpeaker + '\n' + dialogue, dialogue);
        } else {
            deliver(dialogue, dialogue);
        }
    }

    const dialogueCaller1 = base.add(0x1d80d8);
    const dialogueCaller2 = base.add(0x1d8247);
    const nameCaller = base.add(0x1d84f6);
    const choiceCaller = base.add(0x1e1915);

    // 1) Main dialogue hook: 0x1ddf70 (C_elm_mwnd_msg, std::wstring at ecx+0x134)
    Interceptor.attach(base.add(0x1ddf70), {
        onEnter() {
            if (!this.returnAddress.equals(dialogueCaller1) && !this.returnAddress.equals(dialogueCaller2)) {
                return;
            }
            const ecx = this.context.ecx;
            if (!ecx || ecx.isNull()) return;

            const raw = readStdWstring(ecx.add(MSG_TEXT_OFF));
            if (!raw) return;

            const text = cleanLine(raw);
            if (!text || text === lastDialogue) return;

            if (pendingDialogue) flushPending();

            lastDialogue = text;
            pendingDialogue = text;
            dialogueChangedAt = Date.now();
            recentDialogueRaw.set(dedupeKey(text), dialogueChangedAt);
            pendingTimer = setTimeout(flushPending, PAIR_DELAY_MS);
        }
    });

    // 2) Speaker name hook: 0x1e0c20 (C_elm_mwnd_name, std::wstring at ecx+0x60)
    Interceptor.attach(base.add(0x1e0c20), {
        onEnter() {
            if (!this.returnAddress.equals(nameCaller)) return;
            const ecx = this.context.ecx;
            if (!ecx || ecx.isNull()) return;

            const raw = readStdWstringRaw(ecx.add(NAME_TEXT_OFF));
            if (raw === null) return;
            if (raw === '') {
                activeSpeaker = '';
                activeSpeakerAt = 0;
                return;
            }

            if (!isSafeText(raw)) return;
            const name = cleanLine(raw);
            if (!name) return;

            activeSpeaker = name;
            activeSpeakerAt = Date.now();
        }
    });

    // 3) Choices hook: 0x1e2bb0 (C_elm_mwnd_sel, called from 0x1e1915)
    let choiceOffset = null;
    let choiceItems = [];
    let choiceTimer = null;
    let lastChoiceBlock = '';
    let lastChoiceAt = 0;

    function flushChoices() {
        choiceTimer = null;
        const items = choiceItems;
        choiceItems = [];
        if (!items.length) return;

        const block = items.join('\n');
        const now = Date.now();
        const prevLines = lastChoiceBlock ? lastChoiceBlock.split('\n') : [];
        const isRepeat = prevLines.length > 0 && items.every(item => prevLines.includes(item));
        if (isRepeat && now - lastChoiceAt < CHOICE_DEDUPE_MS) {
            lastChoiceAt = now;
            return;
        }

        lastChoiceBlock = block;
        lastChoiceAt = now;
        deliver(block);
    }

    Interceptor.attach(base.add(0x1e2bb0), {
        onEnter() {
            if (!this.returnAddress.equals(choiceCaller)) return;
            const ecx = this.context.ecx;
            if (!ecx || ecx.isNull()) return;

            if (choiceOffset === null) {
                for (let off = 0; off <= 0x260; off += 4) {
                    const s = readStdWstring(ecx.add(off));
                    if (s && s.length >= 2) {
                        choiceOffset = off;
                        break;
                    }
                }
                if (choiceOffset === null) return;
            }

            const raw = readStdWstring(ecx.add(choiceOffset));
            if (!raw) return;
            const text = cleanLine(raw);
            if (!text || choiceItems.includes(text)) return;

            choiceItems.push(text);
            clearTimeout(choiceTimer);
            choiceTimer = setTimeout(flushChoices, CHOICE_SETTLE_MS);
        }
    });

    // 4) C_tnm_msg_back ring-buffer watcher (0x1cfba0 runs every frame, captures prologue & fast-click fallback)
    let msgBackPtr = null;
    let ringTextOff = null;
    let ringInit = false;
    let prevCnt = 0;
    let prevLastIdx = -1;

    function readRingItem(vecBegin, idx) {
        const item = vecBegin.add(idx * MSGBACK_STRIDE);
        if (ringTextOff === null) {
            const preferred = readStdWstring(item.add(0x4));
            if (preferred) {
                ringTextOff = 0x4;
                return cleanLine(preferred);
            }
            for (let off = 0; off <= 0x400; off += 4) {
                const s = readStdWstring(item.add(off));
                if (s && s.length >= 2) {
                    ringTextOff = off;
                    return cleanLine(s);
                }
            }
            return '';
        }
        const s = readStdWstring(item.add(ringTextOff));
        return s ? cleanLine(s) : '';
    }

    function scheduleRingFallback(text) {
        if (!text) return;
        setTimeout(() => {
            const seenAt = recentDialogueRaw.get(dedupeKey(text)) || 0;
            if (Date.now() - seenAt < 2500) return;
            deliver(text, text);
        }, RING_FALLBACK_DELAY_MS);
    }

    Interceptor.attach(base.add(0x1cfba0), {
        onEnter() {
            if (!msgBackPtr && this.context.ecx && !this.context.ecx.isNull()) {
                msgBackPtr = this.context.ecx;
            }
        }
    });

    setInterval(() => {
        if (!msgBackPtr) return;
        try {
            const maxCnt = msgBackPtr.add(MSGBACK_MAX_OFF).readU32();
            if (maxCnt < 16 || maxCnt > 8192) return;

            const curCnt = msgBackPtr.add(MSGBACK_CNT_OFF).readS32();
            const curLastIdx = msgBackPtr.add(MSGBACK_LAST_IDX_OFF).readS32();
            if (curCnt < 0 || curLastIdx < 0 || curLastIdx >= maxCnt) {
                if (curCnt === 0) {
                    ringInit = true;
                    prevCnt = 0;
                    prevLastIdx = -1;
                }
                return;
            }

            if (!ringInit) {
                ringInit = true;
                prevCnt = curCnt;
                prevLastIdx = curCnt > 0 ? curLastIdx : -1;
                return;
            }

            if (curCnt === 0) {
                prevCnt = 0;
                prevLastIdx = -1;
                return;
            }

            if (curCnt === prevCnt && curLastIdx === prevLastIdx) return;

            const vecBegin = msgBackPtr.add(MSGBACK_VEC_OFF).readPointer();
            if (vecBegin.compare(ptr(0x10000)) < 0) return;

            let delta = 0;
            if (prevLastIdx < 0) {
                delta = curCnt;
            } else {
                delta = (curLastIdx - prevLastIdx + maxCnt) % maxCnt;
                if (delta === 0 && curCnt > prevCnt) delta = curCnt - prevCnt;
            }

            prevCnt = curCnt;
            prevLastIdx = curLastIdx;

            // Ignore bulk jumps (e.g. loading a save file with existing history)
            if (delta <= 0 || delta > 6) return;

            for (let step = delta - 1; step >= 0; step--) {
                const idx = (curLastIdx - step + maxCnt) % maxCnt;
                const text = readRingItem(vecBegin, idx);
                if (text) scheduleRingFallback(text);
            }
        } catch (_) {}
    }, 60);

    // 5) Floating object text hook: 0x1b4460 (C_elm_object string renderer, e.g. prologue overlays)
    let objSource = null; // { kind: 'arg', idx } or { kind: 'ecx', off }
    let lastObjText = '';

    function tryExtractObjText(ecx, args) {
        if (objSource) {
            const addr = objSource.kind === 'arg' ? args[objSource.idx] : ecx.add(objSource.off);
            return readStdWstring(addr);
        }
        for (let i = 0; i < 4; i++) {
            const s = readStdWstring(args[i]);
            if (s && s.length >= 2) {
                objSource = { kind: 'arg', idx: i };
                console.log(`[SummerPocketsRB hook] objText at arg${i}`);
                return s;
            }
        }
        if (ecx && !ecx.isNull() && ecx.compare(ptr(0x10000)) >= 0) {
            for (let off = 0; off <= 0x260; off += 4) {
                const s = readStdWstring(ecx.add(off));
                if (s && s.length >= 2) {
                    objSource = { kind: 'ecx', off };
                    console.log(`[SummerPocketsRB hook] objText at ecx+0x${off.toString(16)}`);
                    return s;
                }
            }
        }
        return '';
    }

    Interceptor.attach(base.add(0x1b4460), {
        onEnter(args) {
            const raw = tryExtractObjText(this.context.ecx, args);
            if (!raw) return;
            const text = cleanLine(raw);
            if (!text || text.length < 2 || text === lastObjText) return;
            lastObjText = text;
            deliver(text, text);
        }
    });

    // 6) Fantasy interlude sprite hook (ef_character01..08.g00 via C_elm_object::create_object at 0x1eb910)
    const OBJ_PAT_NO_OFF = 0x364;
    let lastEfId = '';
    let lastEfAt = 0;

    Interceptor.attach(base.add(0x1eb910), {
        onEnter() {
            const raw = readStdWstringRaw(this.context.esp.add(4));
            if (!raw) return;
            const m = raw.toLowerCase().match(/ef_character0[1-8]/);
            if (!m) return;

            const key = m[0];
            const lines = EF_CHARACTER_LINES[key];
            if (!lines) return;
            const obj = this.context.ecx;

            setTimeout(() => {
                try {
                    const patNo = obj.add(OBJ_PAT_NO_OFF).readS32();
                    if (patNo < 0 || patNo >= lines.length) return;
                    const id = `${key}:${patNo}`;
                    const now = Date.now();
                    if (id === lastEfId && now - lastEfAt < 10000) return;
                    lastEfId = id;
                    lastEfAt = now;
                    const line = lines[patNo];
                    if (line) deliver(line, line);
                } catch (_) {}
            }, 60);
        }
    });

    console.log('[SummerPocketsRB hook] 2.2.0 ready');
})();
