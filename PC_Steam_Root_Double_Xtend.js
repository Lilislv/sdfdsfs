// ==UserScript==
// @name         Root Double -Before Crime * After Days- Xtend Edition (JP PC Port)
// @version      2.2.0
// @author       Antigravity
// @description  Full VM text/choice/insert/RouteSelect/TIPS hooks + real-time play_se JP Bible voiceovers + timed movie subtitles for rwxe.exe
// ==/UserScript==
'use strict';

const __e = Process.enumerateModules()[0];
const sjis = new TextDecoder('shift_jis');

console.log(`[Root Double Xe] v2.2.0 Base = ${__e.base} (${__e.name})`);

// =============================================================================
// 1. Safe Shift-JIS C-string reader & text cleaner
// =============================================================================
function readShiftJisCString(ptrVal, maxLen = 2048) {
    if (!ptrVal || ptrVal.isNull()) return '';
    const bytes = [];
    for (let off = 0; off < maxLen; ) {
        try {
            const chunk = new Uint8Array(ptrVal.add(off).readByteArray(64));
            const nul = chunk.indexOf(0);
            if (nul !== -1) {
                for (let i = 0; i < nul; i++) bytes.push(chunk[i]);
                break;
            }
            for (let i = 0; i < chunk.length; i++) bytes.push(chunk[i]);
            off += 64;
        } catch (e) {
            try {
                while (off < maxLen) {
                    const b = ptrVal.add(off).readU8();
                    if (b === 0) break;
                    bytes.push(b);
                    off++;
                }
            } catch (_) {}
            break;
        }
    }
    if (bytes.length === 0) return '';
    return sjis.decode(new Uint8Array(bytes));
}

function cleanText(s) {
    if (!s) return '';
    return s
        .replace(/%N/g, '')
        .replace(/%[A-Za-z][0-9A-Fa-f]*/g, '')
        .replace(/\{([^|{}]+)\|[^}]+\}/g, '$1')
        .replace(/[\r\n]+[\t \u3000]*/g, '')
        .trim();
}

// =============================================================================
// 2. Verbatim Japanese Bible Epigraph Voiceover Map by se.cpk ID
//    During route-start Bible cutscenes, the engine plays these lines via
//    op_71 -> play_se (RVA 0x002890, arg0 = se_id) in real time, then logs
//    English entries via op_86 at the end. Hooking play_se emits each Japanese
//    line live the exact moment the voice starts!
// =============================================================================
const BIBLE_JP_BY_SE_ID = {
    // √After Chapter0 — イザヤ書 24:22 (se 478..480 == vo 18400..18402)
    478: '彼らは、捕虜が集められるように牢に集められ、獄に閉じ込められる。',
    479: '多くの日が経った後、彼らは罰せられる。',
    480: '旧約聖書　イザヤ書２４章２２節',

    // √Before Chapter0 — 詩篇 88:8 (se 491..494 == vo 24892..24895)
    491: 'あなたは私から、親しい者を遠ざけられました。',
    492: '彼らにとって、私は忌むべき者となりました。',
    493: '私は閉じ込められて、逃げることができません。',
    494: '旧約聖書　詩篇８８章８節',

    // √Current Chapter0 — マルコによる福音書 5:9 (se 11..13 == vo 12560..12562)
    11:  'そこでイエスが「名は何と言うのか」とお尋ねになると、彼は答えた。',
    12:  '「我が名はレギオン。我らは多数であるがゆえに」',
    13:  '新約聖書　マルコによる福音書５章９節',

    // √Double Chapter0 — エゼキエル書 25:17 (se 3, 4, 9 == vo 5142, 5143, 9361)
    3:   '暗黒の谷間で弱き者を、愛と善意により導く者に祝福を。',
    4:   '彼こそは兄弟を守り、迷い子たちを救う者なり。',
    9:   '旧約聖書　エゼキエル書２５章１７節',

    // √Double Chapter7 — 雅歌 6:1 (se 6, 14, 1, 0 == vo 8183, 15746, 3737, 1945)
    6:   'あなたの愛する者は、どこへ行ったか。',
    14:  'あなたの愛する者は、どこへ赴いたか。',
    1:   '私たちは、あなたと共に尋ねよう。',
    0:   '旧約聖書　雅歌６章１節',
};

function cleanUiText(s) {
    if (!s) return '';
    return s
        .replace(/(?:%N){2,}/g, '\n')
        .replace(/%N/g, '')
        .replace(/%[A-Za-z][0-9A-Fa-f]*/g, '')
        .replace(/\{([^|{}]+)\|[^}]+\}/g, '$1')
        .replace(/[ \t\u3000]*\n[ \t\u3000]*/g, '\n')
        .trim();
}

function hasJapanese(s) {
    return /[\u3000-\u30ff\u3400-\u9fff\uff01-\uff5e]/.test(s);
}

// =============================================================================
// 3. Timed Japanese Subtitles / Voiceover Lines for All 6 Story Movies
//    Synced to IMediaControl::Run() (RVA 0x003797) with a +500ms safety margin
//    so a line NEVER appears in the hook earlier than in the video.
//    Cancelled immediately on IMediaControl::Stop() (RVA 0x003852).
// =============================================================================
const MOVIE_SUBTITLES = {
    // [1] MOV_AED.wmv — Route A Ending (spoken press-conference report over credits)
    1: [
        [65500,  'それではこれより、先日のラボ爆発事件に関する第三次報告をさせていただきます。'],
        [72500,  'まず皆さんもすでにご存じかとは思いますが、事件の概要から。'],
        [77500,  '事件が発生したのは９月１６日、午前６時１９分。'],
        [83500,  'ラボの地下エリアにて、同時多発的に爆発と火災が起こったことが発端になります。'],
        [89500,  'そして同日、６時２６分。'],
        [92500,  '緊急災害マニュアルに従って救助要請を行った、特別高度救助隊シリウスが現場に到着。'],
        [99500,  'ラボの地上エリアにて、救助活動を開始しました。'],
        [104500, 'ほどなくラボの地下エリアにいた研究員、および職員の避難は、一部の例外を除き終了しました。'],
        [111500, 'しかしシリウスの隊員５名が、職員の勧告を無視して地下へ進入。'],
        [117500, '同隊司令長との連絡も途絶。'],
        [120500, 'ラボ内でケースＮが発令されたのは、その直後、７時１５分のことでした。'],
        [127500, 'それからラボ内で起こったことに関しては、不明な点が多いのですが、'],
        [132500, '少なくとも１２時２０分までは、シリウスの隊員３名が救助活動を行っていたことが、同隊の通信記録に残っておりました。'],
        [141500, 'そして１８時１７分。ラボ中心部で大規模な爆発が発生。'],
        [146500, 'ラボの地下エリアと地上エリアを閉鎖していた隔壁が開いたのは、その２分後になります。'],
    ],

    // [3] MOV_APR.wmv — √After Preview + Watase closing voiceover
    3: [
        [19500, '原子力研究所・ラボに閉じ込められた９人の男女。'],
        [24500, '生き残れるのは、わずか６人。'],
        [29500, '絶望的な状況を前に、彼らはラボの脱出を試みる。'],
        [35500, '必死の脱出劇。'],
        [38500, 'だが生き延びようとする者たちを、現実が嘲り笑う。'],
        [44500, '燃え広がる炎。全てを侵食する放射線。'],
        [47500, '極限状態による疲労と心労が頂点に達し、'],
        [51000, '死の臭いがたちこめたとき、'],
        [53500, '彼らの心の中に宿るもの。'],
        [57500, 'それは、全てを諦めない勇気なのか、'],
        [61500, 'それとも――'],
        [74000, '未来は与えられるものじゃない。'],
        [76800, '未来に絶望はない。'],
        [79800, '未来は――俺たちが決める。'],
    ],

    // [5] MOV_BPR.wmv — √Before Preview + Yuuri closing voiceover
    5: [
        [14500, '穏やかな日々を謳歌する少年たち。'],
        [20500, 'しかしその平穏は、１つの小さな事故から崩れ出した。'],
        [27500, '遠巻きに少年を見つめる、謎の少女。'],
        [32500, '隣人から伝えられる、不穏な警告。'],
        [36500, '覚醒していく少年の能力と、'],
        [39500, '蘇る忌まわしい過去の記憶。'],
        [42500, 'その中で彼らは、本当の恐怖を知ることになる。'],
        [48500, '大切な人を守るため、'],
        [51500, '自らの過去を清算するため、'],
        [54500, '少年たちは原子力研究所・ラボに向かう。'],
        [61500, 'たとえそこに、残酷な真実が待ち受けていようとも――'],
        [77500, '必ず君を救い出してみせる。'],
        [81500, 'そのためなら何度だって、君の時間を過去へ巻き戻す。'],
    ],

    // [7] MOV_CPR.wmv — √Current Preview + Natsuhiko closing voiceover
    7: [
        [11500, '男は無数の謎に翻弄され、信じていた者にさえ疑われ、'],
        [17500, 'ついに力尽きた。'],
        [21500, 'だがそんな彼を、影から見続けてきた少年がいた。'],
        [26500, '彼は知っている。男が聴き続けてきた『幻聴』の正体を。'],
        [32500, '少年が男の凶弾に倒れ、そして再び起き上がるまでに、あの場所で何が起きたのか。'],
        [40500, 'それは描かれる事のなかった、もう１つのサバイバル。'],
        [45500, '少年が傍観する事をやめ、自ら立ち上がると決めた時、'],
        [50500, '物語は終局に向けて動き出す――'],
        [68500, '過去と未来――今、二つのルートが一つに重なり合う。'],
    ],

    // [10] MOV_DPR.wmv — √Double Preview + Kazami closing voiceover
    10: [
        [8500,  '少年は全ての謎を解くため、傷だらけの体で立ち上がった。'],
        [15500, '力尽き倒れた男は、再び『目覚めよ』と呼ぶ声を聞いた。'],
        [21500, '混迷を極める状況下で、２人は力を合わせる事を決意した。'],
        [27500, '覚醒する少年の真の能力。'],
        [30500, 'ついに蘇る男の記憶。'],
        [33500, '知りえなかった９人の過去と、明らかになる真の敵。'],
        [39500, '彼らの運命を歪ませた、怪物の正体とは？'],
        [44500, '闇の中で９つの信念が交錯する時、'],
        [48500, '彼らは再び、命の選択を迫られる――'],
        [61500, '誰かのために全てを壊すのか。'],
        [65500, '全てのために誰かを殺すのか。'],
    ],

    // [12] MOV_IN00.wmv — Natsuhiko memory-erasure cutscene (1fps-verified timestamps)
    12: [
        [2000,  '──その瞬間──！'],
        [3800,  '夏彦の思考は、闇に閉ざされた。'],
        [6800,  '記憶が見る間に崩れていくのがわかる。'],
        [10800, '夏彦\n（くッ……急げ！）'],
        [13800, '夏彦\n（ぼくが消滅するより早く、彼女を消してしまうんだ！）'],
        [17800, 'それはほんのわずかな刹那、現実時間にすれば一瞬の戦い。'],
        [23800, 'だがそれでも能力の優劣により、記憶消去の速度にも差が出て──'],
        [28800, '夏彦\n（ま、間に合わない！？）'],
        [32800, '夏彦が彼女を消すより早く、彼女が夏彦を消していく。'],
        [38800, '夏彦の心中にある、わずかな躊躇。'],
        [43800, '夏彦\n（それが能力の発現を阻害して──！）'],
        [48800, 'しまった、と思った時は遅かった。'],
        [53800, '弾けるような痛みと共に'],
        [58800, '脳内に閃光が瞬いた。'],
        [61800, '夏彦\n「！！」'],
        [63800, '見る間に夏彦の、全ての記憶が消えていく。'],
        [68800, '人格が消失していくのがわかる。'],
        [72800, '夏彦\n（──……あぁ）'],
        [75800, '＊彦\n（────　消えていく……）'],
        [79800, '＊＊\n（ぼくが、消えていく……！）'],
        [83800, 'そして夏彦が意識の片隅に、大切な彼女の事を思い浮かべた時──'],
    ],
};

// =============================================================================
// 4. Emission, Deduplication, Batching & Movie Subtitle Scheduler
// =============================================================================
let pendingName = '';
let pendingNameTime = 0;
let lastSent = '';
let lastSentTime = 0;

let overlayBuf = [];
let overlayTimer = null;

let choiceBuf = [];
let choiceTimer = null;

let movieTimers = [];

function emit(text) {
    if (!text || !hasJapanese(text)) return;
    const now = Date.now();
    if (text === lastSent && now - lastSentTime < 500) return;
    lastSent = text;
    lastSentTime = now;
    trans.send(text);
}

function flushOverlay() {
    if (overlayTimer) {
        clearTimeout(overlayTimer);
        overlayTimer = null;
    }
    if (overlayBuf.length === 0) return;
    const joined = overlayBuf.join('\n');
    overlayBuf = [];
    emit(joined);
}

function queueOverlay(text) {
    if (!text) return;
    if (overlayBuf.length > 0 && overlayBuf[overlayBuf.length - 1] === text) return;
    overlayBuf.push(text);
    if (overlayTimer) clearTimeout(overlayTimer);
    overlayTimer = setTimeout(flushOverlay, 120);
}

function flushChoices() {
    if (choiceTimer) {
        clearTimeout(choiceTimer);
        choiceTimer = null;
    }
    if (choiceBuf.length === 0) return;
    const joined = choiceBuf.join('\n');
    choiceBuf = [];
    emit(joined);
}

function queueChoice(text) {
    if (!text) return;
    if (choiceBuf.indexOf(text) !== -1) return;
    choiceBuf.push(text);
    if (choiceTimer) clearTimeout(choiceTimer);
    choiceTimer = setTimeout(flushChoices, 60);
}

function clearMovieTimers() {
    if (movieTimers.length > 0) {
        for (let i = 0; i < movieTimers.length; i++) {
            clearTimeout(movieTimers[i]);
        }
        movieTimers = [];
    }
}

function scheduleMovieSubtitles(movieId) {
    clearMovieTimers();
    const lines = MOVIE_SUBTITLES[movieId];
    if (!lines || lines.length === 0) return;
    console.log(`[Root Double Xe] Movie #${movieId} started -> scheduled ${lines.length} timed lines`);
    for (let i = 0; i < lines.length; i++) {
        const delayMs = lines[i][0];
        const lineText = lines[i][1];
        const t = setTimeout(function () {
            emit(lineText);
        }, delayMs);
        movieTimers.push(t);
    }
}

function handleDialogue(msg) {
    flushOverlay();
    flushChoices();
    const useName = pendingName && (Date.now() - pendingNameTime < 2500);
    const out = useName ? `${pendingName}\n${msg}` : msg;
    pendingName = '';
    emit(out);
}

function handleName(name) {
    if (!hasJapanese(name)) return;
    pendingName = name;
    pendingNameTime = Date.now();
}

function handleInsert(msg) {
    if (!hasJapanese(msg)) return;
    queueOverlay(msg);
}

// =============================================================================
// 5. Attach Hooks to rwxe.exe
// =============================================================================
function attachStrHook(label, rva, reg, offset, onText) {
    const addr = __e.base.add(rva);
    console.log(`[Root Double Xe] Hook ${label} @ ${addr} (RVA 0x${rva.toString(16)}, ${reg}+0x${offset.toString(16)})`);
    Interceptor.attach(addr, function () {
        const ptrVal = offset ? this.context[reg].add(offset) : this.context[reg];
        const raw = readShiftJisCString(ptrVal);
        const text = cleanText(raw);
        if (!text) return;
        onText(text);
    });
}

// Speaker names: 0x47 + 0xd9/0x16b
attachStrHook('op_47_name',  0x02a6b2, 'eax', 0, handleName);
attachStrHook('op_16b_name', 0x02ac22, 'edi', 0, handleName);

// Main dialogue & narration: 0x45 + 0xd7/0x169 + 0x46 + 0xd8/0x16a
attachStrHook('op_45_msg',   0x028f5f, 'edi', 0, handleDialogue);
attachStrHook('op_169_msg',  0x02986a, 'edi', 0, handleDialogue);
attachStrHook('op_46_msg',   0x029d76, 'eax', 0, handleDialogue);
attachStrHook('op_16a_msg',  0x02a29d, 'eax', 0, handleDialogue);

// Special / inline / fullscreen text: 0x85 + 0x117/0x1a9 + 0x90/0x122/0x1b4
attachStrHook('op_85_text',  0x02b03e, 'eax', 0, handleInsert);
attachStrHook('op_1a9_text', 0x02b55d, 'edi', 0, handleInsert);
attachStrHook('op_1b4_text', 0x02ee81, 'eax', 0, handleInsert);

// Insert / overlay text: 0x86/0x118/0x1aa (English Bible backlog entries auto-filtered by hasJapanese)
attachStrHook('op_86_overlay', 0x02d93d, 'eax', 0, handleInsert);

// Real-time Bible epigraph voiceovers via play_se (RVA 0x002890, arg0 [esp+4] = se_id)
const playSeAddr = __e.base.add(0x002890);
console.log(`[Root Double Xe] Hook play_se (Bible live) @ ${playSeAddr} (RVA 0x002890)`);
Interceptor.attach(playSeAddr, function () {
    try {
        const seId = this.context.esp.add(4).readS32();
        const jpBible = BIBLE_JP_BY_SE_ID[seId];
        if (jpBible) {
            flushOverlay();
            emit(jpBible);
        }
    } catch (_) {}
});

// Choices: 0x31, 0xc3, 0x155, 0x156 (choice struct in eax, Shift-JIS label at eax+8)
attachStrHook('op_31_choice',  0x023a21, 'eax', 8, queueChoice);
attachStrHook('op_c3_choice',  0x023ea1, 'eax', 8, queueChoice);
attachStrHook('op_155_choice', 0x02425f, 'eax', 8, queueChoice);
attachStrHook('op_156_choice', 0x0246af, 'eax', 8, queueChoice);

// Movie playback start (right after IMediaControl::Run() returns) & stop/skip (IMediaControl::Stop())
const movRunAddr = __e.base.add(0x003798);
console.log(`[Root Double Xe] Hook movie_run @ ${movRunAddr} (RVA 0x003798)`);
Interceptor.attach(movRunAddr, function () {
    try {
        const movieId = this.context.ebp.add(8).readU32();
        scheduleMovieSubtitles(movieId);
    } catch (e) {
        console.warn('[Root Double Xe] movie_run hook error: ' + e);
    }
});

const movStopAddr = __e.base.add(0x003854);
console.log(`[Root Double Xe] Hook movie_stop @ ${movStopAddr} (RVA 0x003854)`);
Interceptor.attach(movStopAddr, function () {
    clearMovieTimers();
});

// UI Screen Hooks (called every frame at 60fps — emit once on change or screen reopen)
let lastRouteText = '';
let lastRouteSeen = 0;
const routeDescAddr = __e.base.add(0x047921);
console.log(`[Root Double Xe] Hook route_select @ ${routeDescAddr} (RVA 0x047921, edx)`);
Interceptor.attach(routeDescAddr, function () {
    const raw = readShiftJisCString(this.context.edx, 4096);
    const text = cleanUiText(raw);
    if (!text) return;
    const now = Date.now();
    if (text !== lastRouteText || now - lastRouteSeen > 500) {
        lastRouteText = text;
        emit(text);
    }
    lastRouteSeen = now;
});

let lastTipsText = '';
let lastTipsSeen = 0;
const tipsDetailAddr = __e.base.add(0x04556c);
const TIPS_TITLE_BASE = __e.base.add(0x00112b50);
const TIPS_DESC_BASE  = __e.base.add(0x00112b60);
console.log(`[Root Double Xe] Hook tips_detail @ ${tipsDetailAddr} (RVA 0x04556c, esi)`);
Interceptor.attach(tipsDetailAddr, function () {
    try {
        const off = this.context.esi;
        const titlePtr = TIPS_TITLE_BASE.add(off).readPointer();
        const descPtr  = TIPS_DESC_BASE.add(off).readPointer();
        const title = cleanText(readShiftJisCString(titlePtr, 512));
        const desc  = cleanUiText(readShiftJisCString(descPtr, 4096));
        if (!desc) return;
        const text = title ? `${title}\n${desc}` : desc;
        const now = Date.now();
        if (text !== lastTipsText || now - lastTipsSeen > 500) {
            lastTipsText = text;
            emit(text);
        }
        lastTipsSeen = now;
    } catch (_) {}
});
