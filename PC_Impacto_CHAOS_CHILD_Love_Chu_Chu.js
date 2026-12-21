// ==UserScript==
// @name         [PC] CHAOS;CHILD らぶchu☆chu!! (Impacto)
// @version      1.2.0
// @author       Serichka
// @description  Committee of Zero Impacto PC port (impacto.exe, x64)
// * Attach Agent to impacto.exe.
// * Hooks dialogue (ADV/NVL/delusion), choices, TIPS, Yes/No Trigger charts,
//   corkboard MapSystem case cards (SELECT THIS cursor), and all text-bearing
//   CGs/letters/phones/forums not logged in SC3 text.
// ==/UserScript==

'use strict';

// ============================================================================
// Configuration
// ============================================================================
const VERSION = '1.2.0';
const SHOW_FURIGANA = true;         // true: 現実化(リアルブート), false: 現実化
const SPEAKER_SEPARATOR = '\n';     // Matches MD3/сасасагу format: Name\nDialogue
const HOOK_CHOICES = true;          // Hook SelectionMenu::AddChoice
const HOOK_TIPS = true;             // Hook TipsPage::SetString (TIPS menu)
const HOOK_YESNO_TRIGGER = true;    // Hook YesNoTrigger (YNTRG_BG0..3 questions & results)
const HOOK_MAP_BOARD = true;        // Hook MapSystem corkboard case cards under SELECT THIS
const HOOK_BG_IMAGES = true;        // Hook Bg2D::LoadAsync (letters, memos, threads, CGs)
const CHOICE_BATCH_MS = 80;         // Batch window for grouping choice items
const MAP_HOVER_DEBOUNCE_MS = 250;  // Cursor must stay on a card this long before sending
const MAP_SEND_ONCE_PER_BOARD = true; // Send each board card at most once until board closes
const DUPLICATE_WINDOW_MS = 400;    // Suppress identical re-triggers within this window
const BG_DUPLICATE_WINDOW_MS = 5000;
const MAX_STRING_BYTES = 0x8000;
const DEBUG_LOG = false;

const sendText = trans.send(text => text, '200+');

// ============================================================================
// AOB patterns + verified RVAs for impacto.exe (build 1.0.0, 2026-12-20, x64)
// ============================================================================
const TARGETS = {
    // Impacto::DialoguePage::AddString(DialoguePage* this, Vm::Sc3VmThread* ctx, ...)
    dialogueAddString: {
        name: 'DialoguePage::AddString',
        rva: 0x045600,
        pattern:
            '40 53 55 56 57 41 56 48 83 EC 20 ' +
            '80 3D ?? ?? ?? ?? 00 ' +
            '48 8D 05 ?? ?? ?? ?? ' +
            '44 8B 52 34 ' +
            '48 8D 1D ?? ?? ?? ?? ' +
            '48 0F 45 D8 48 8B F2 8B 42 24',
    },
    // Impacto::Vm::Sc3VmThread::GetIp (resolves ScriptBuffers & MsbBuffers globals)
    getIp: {
        name: 'Sc3VmThread::GetIp',
        rva: 0x2353B0,
        pattern:
            '44 8B 41 24 ' +
            '48 8D 05 ?? ?? ?? ?? ' +
            '49 C1 E0 04 ' +
            '48 8D 15 ?? ?? ?? ?? ' +
            '80 B9 1C 01 00 00 00 ' +
            '48 0F 44 D0 8B 41 34 49 03 04 10 C3',
    },
    // Impacto::UI::SelectionMenu::AddChoice(SelectionMenu* this, Vm::BufferOffsetContext* ctx)
    selectionAddChoice: {
        name: 'SelectionMenu::AddChoice',
        rva: 0x1D1550,
        pattern:
            '48 89 5C 24 18 48 89 6C 24 20 56 57 41 56 ' +
            '48 81 EC C0 01 00 00 ' +
            '48 8B 05 ?? ?? ?? ?? ' +
            '48 33 C4 48 89 84 24 B0 01 00 00 ' +
            '8B 42 14 4C 8D 44 24 50',
    },
    // Callsite inside TipsMenu::CCLCC::SwitchToTipId calling TipsPage::SetString (RVA 0x043DE0)
    tipsCallsite: {
        name: 'TipsMenu::CCLCC->TipsPage::SetString',
        rva: 0x1820E0,
        callOffset: 37, // E8 <rel32> starts at +37, next RIP at +42
        pattern:
            'C0 E8 ?? ?? ?? ?? 48 8B 10 48 8D 4D F0 E8 ?? ?? ?? ?? ' +
            '48 8B 47 60 48 8D 4F 60 FF 50 08 48 8D 55 F0 48 8D 4F 60 ' +
            'E8 ?? ?? ?? ?? C6 87 49 01 00 00',
    },
    // Impacto::UI::CCLCC::YesNoTrigger::Start(YesNoTrigger* this, int bgIndex, int, int)
    yesNoStart: {
        name: 'YesNoTrigger::Start',
        rva: 0x199A70,
        pattern:
            '48 8B C4 48 89 58 10 48 89 78 18 55 ' +
            '48 8D A8 C8 FE FF FF 48 81 EC 30 02 00 00 ' +
            '0F 29 70 E8 48 8B 05 ?? ?? ?? ?? 48 33 C4 ' +
            '48 89 85 10 01 00 00 66',
    },
    // Impacto::UI::CCLCC::YesNoTrigger::Update(YesNoTrigger* this, float dt)
    yesNoUpdate: {
        name: 'YesNoTrigger::Update',
        rva: 0x199C80,
        pattern:
            '48 8B C4 48 89 58 18 55 56 57 48 8D 68 A1 ' +
            '48 81 EC A0 00 00 00 0F 29 70 D8 0F 29 78 C8 ' +
            '44 0F 29 40 B8 48 8B 05 ?? ?? ?? ?? 48 33 C4 48 89 45 0F',
    },
    // Callsite inside InstBGload calling Bg2D::LoadAsync (RVA 0x02B230)
    bgLoadCallsite: {
        name: 'InstBGload->Bg2D::LoadAsync',
        rva: 0x23FA63,
        callOffset: 10, // E8 <rel32> starts at +10, next RIP at +15
        pattern:
            '48 8B 48 08 8B D6 48 83 C1 08 ' +
            'E8 ?? ?? ?? ?? 48 8B D5 48 8B CB ' +
            'E8 ?? ?? ?? ?? C6 05 ?? ?? ?? ?? 01',
    },
    // Impacto::UI::CCLCC::MapSystem::MapPoolSelect(MapSystem* this, int mode)
    mapPoolSelect: {
        name: 'MapSystem::MapPoolSelect',
        rva: 0x190300,
        pattern:
            '40 57 41 55 48 83 EC 38 ' +
            '48 63 05 ?? ?? ?? ?? ' +
            '4C 8D 2D ?? ?? ?? ?? ' +
            '48 8B F9 41 C7 44 85 00 02 00 00 00 ' +
            '85 D2 0F 85 ?? ?? ?? ??',
    },
    // Impacto::UI::CCLCC::MapSystem::Update wrapper (resolves SF_MAPENABLE & FlagWork)
    mapSystemUpdate: {
        name: 'MapSystem::Update',
        rva: 0x195310,
        pattern:
            '40 53 48 83 EC 30 ' +
            '48 63 05 ?? ?? ?? ?? ' +
            '48 8B D9 48 8D 0D ?? ?? ?? ?? ' +
            '0F 29 74 24 20 0F 28 F1 83 3C 81 00 74 1A ' +
            '8B 0D ?? ?? ?? ?? E8 ?? ?? ?? ?? 84 C0 74 0B',
    },
};

// ============================================================================
// Transcribed Yes/No Trigger Charts (system.mpk IDs 35..38: YNTRG_BG0..3)
// ============================================================================
const YESNO_DATA1_NODES = {
    0: '彼女がいたことがある',
    1: '初デートは渋谷より秋葉原',
    2: '人徳はあるほうだ',
    3: 'お姉さんにぐっと来ない',
    4: '部活は文化部より運動部の子がタイプ',
    5: 'パソコン通信なんて興味ないぜ',
    6: 'おしゃべりは好きじゃない',
    7: '甘いものに目がない',
    8: '時と場合によっては嘘も方便だ',
    9: 'コギャルより天然むすめ',
    10: 'イヤホンよりヘッドホンがいい',
    11: '甘えられると甘やかしたくなる',
    12: '部活動は積極的だ',
    13: 'ファッション誌は複数買いが基本',
    14: '優しいお姉さんタイプ\n甘えたがりのあなたには優しいお姉さんタイプがぴったり！思い切って甘えてみて。その子もあなたが甘えてくるのを待ってるかも？',
    15: '妹みたいな後輩タイプ\n面倒見のいいあなたには妹みたいな後輩タイプがぴったり！かわいがっているうちに頼られることも増えてきて…？',
    16: '無口な後輩タイプ\n落ち着いているあなたには無口な後輩タイプがぴったり！会話がなくても一緒にいるだけで落ち着ける関係が築いていけば…？',
    17: '生意気な後輩タイプ\n優しいあなたには生意気な後輩タイプがぴったり！わがままを広い心で受け止めてあげれば生意気なあの子から甘えられちゃうかも？',
    18: '年下の幼馴染タイプ\n頼りがいのあるあなたには年下の幼馴染タイプがぴったり！かっこいいところを見せると、男として意識してもらえるかも？',
};

const YESNO_DATA2_NODES = {
    0: '幼馴染という言葉にあこがれる',
    1: '同い年と年下だったら当然年下が好き',
    2: '巨乳派です',
    3: 'ついつい傷つけちゃうのも愛の形',
    4: '学食よりも家弁がいい',
    5: '小さな嘘も絶対許さない',
    6: '子供っぽいと周りに言われる',
    7: 'テストはいつも赤点',
    8: '意外と読書家',
    9: '自分はロリコンじゃない',
    10: 'ロングヘアよりショートカット',
    11: 'あんまり饒舌な人は苦手だ',
    12: '休日は家でゲーム',
    13: '死ぬまでパリピでいたい',
    14: '貴方は 甘えん坊タイプ\n明るく社交性の高い君は甘えん坊タイプ。甘えるのはOKだが、わがままの言い過ぎには注意だ！',
    15: '貴方は しっかり者タイプ\n文武両道でリーダーシップに優れている君はしっかり者タイプ。たまにはノリよく生きようぜ！',
    16: '貴方は 自由型マイペースタイプ\n極端に無口で、おとなしい君は、自由型マイペースタイプ。自由行動も度がすぎると孤立しちゃうぞ！',
    17: '貴方は 周りから頼られる兄貴タイプ\n流行に敏感で「今どき」な君は周りから頼られる兄貴タイプ。なんかすごいまわりから頼られてそう！うん。',
    18: '貴方は かわいがられ上手タイプ\n童顔なうえ穏健で引っ込み思案な君はかわいがられ上手タイプ。かわいがられるってのはいいことだな！',
};

const YESNO_TITLES = {
    0: 'Yes/Noでチェック！ アナタが本気でオトすべき 理想のカノジョはこんな女だ！',
    1: 'Yes/Noでチェック！ アナタが本気でオトすべき 理想のカノジョはこんな女だ！',
    2: '第3回 おたのしみコーナー 性格診断テスト',
    3: '第3回 おたのしみコーナー 性格診断テスト',
};

function getYesNoNodeText(bgIndex, nodeIndex) {
    if (bgIndex === 0) return YESNO_DATA1_NODES[nodeIndex] || '';
    if (bgIndex === 1) {
        if (nodeIndex === 18) return '（ページが破れている）';
        return YESNO_DATA1_NODES[nodeIndex] || '';
    }
    if (bgIndex === 2) return YESNO_DATA2_NODES[nodeIndex] || '';
    if (bgIndex === 3) {
        if (nodeIndex === 14) {
            return '貴方は 親友と一生を添い遂げるタイプ\n根暗（笑）な君は親友と一生を添い遂げるタイプ。大丈夫だ、その親友さえいれば君は寂しくない！！';
        }
        return YESNO_DATA2_NODES[nodeIndex] || '';
    }
    return '';
}

// ============================================================================
// Transcribed Text-Bearing BG/CG/Letter/Phone/Thread Images (bg.mpk IDs)
// ============================================================================
const SHIBUYA_NIUZ_TEXT =
    '渋谷にうず\n' +
    '渋谷の『今』をお届けするプログラム。皆様が、悔いのない一日を始められること、祈っています。\n' +
    '閲覧中の動画：渋谷にうず\n' +
    '管理人：ケイ 本サイトへのお問い合わせはコチラ';

const BG_TEXT_MAP = {
    // CC_IBG001a.PNG
    344: '緊急特番\n渋谷大地震の',
    // CC_IBG008a.PNG
    348:
        'Cool-Cat PRESS\n' +
        '総力特集 都内の女の子1000人アンケート 彼女たちの本音暴露します!!\n' +
        '女性が必ず落ちる告白の言葉100\n' +
        '今、一体どんな男が求められているのか徹底大解剖！\n' +
        '気になる彼女を確実にモノにしたい…そんなCCP読者究極の恋愛バイブル\n' +
        '大注目!!この秋攻略 人気集中！時計・シューズ・バッグ新作カタログ掲載\n' +
        '必見!! 古着専門店での選び方 今「古着」を極める\n' +
        '今流行りのアウトドアアイテム / みんなが乗ってるクルマ教えて',
    // CC_IBG010a.PNG
    350:
        '渋谷で謎の連続猟奇事件！ 『ニュージェネレーションの狂気』とは？\n' +
        'インターネットの大型匿名掲示板『＠ちゃんねる』で囁かれてる真相とは！？\n' +
        '現場に残されている『その目、だれの目？』とは？\n' +
        '鉄塔に3人の遺体吊るされる\n' +
        '渋谷区で男性の変死遺体\n' +
        '男性遺体の腹部から死亡胎児見つかる\n' +
        '壁に男性遺体埋め付け',
    // CC_PBG001a.PNG
    373:
        'マイブレイン / 廃棄場 / Internet Escape / HACHIBASE / AfterAction / PhotoStore ELEMENT\n' +
        'GRAPHICS ショートカット / MOVIES ショートカット / 回収物 ショートカット / 渋谷事件考察 ショートカット',
    // CC_PBG007a.PNG
    374: SHIBUYA_NIUZ_TEXT,
    // CC_PBG049a.png
    375:
        'File No.0329\n' +
        '杯田理子(ハイダリコ) Riko Haida\n' +
        '年齢：18歳\n' +
        '能力：パイロキネシス\n' +
        '渋谷地震当時12歳。\n' +
        'AH東京総合病院のデータサーバー内に電子カルテを発見。地震の際に顔面及び身体に火傷を負ったとの記録あり。\n' +
        'その時の失意や憎悪が因子と結びついてパイロキネシス能力が発現したと考えられる。\n' +
        '当初、ニュージェネレーションの狂気の再来事件の被疑者「南沢泉理」と混同されたが、捜査中に自宅マンションで焼死。その後、身元が確定。\n' +
        '遺体には鉄筋が突き刺さっているなど不審な点が多く、真犯人の手で殺害されたとみられるが、遺体の損壊が激しく、',
    // CL_IBG002A.png
    377: '神成岳志\n着信中…',
    // CL_IBG003A.png (Wakui's letter)
    378:
        'Ark Heart 東京総合病院\n' +
        'やあ、久野里くん。またキミのような聡明な女性と関わることが出来て、うれしい限りだ。\n' +
        'まさか、僕――和久井修一のことなど覚えていないとか、寂しいことは言ってくれるなよ？\n' +
        '目の前で眠っている少女はね、佐久間たちが発見した能力者の中でもかなり特殊な存在だ。\n' +
        'とある病院の拘禁室に、たったひとり、ずっと意識のない状態で監禁されていた。\n' +
        'ご覧の通り、全身を拘束衣に包まれ、身動き一つできず……まるで懲罰房の囚人扱いだ。\n' +
        'こんないたいけな少女になぜ？と僕の胸は痛んだが……\n' +
        '残されていた電子カルテを見て、納得がいった。\n' +
        'おそらくキミもそうだろう。\n' +
        'さて。いまさら訊くまでもないが、当然、「因果律」というものをキミは知っているね？\n' +
        '全ての事象には「原因」があり、それによって「結果」が生じる。\n' +
        '今回のカオスチャイルド症候群の事件も、もちろん因果律の輪の中にあった。\n' +
        'ところが、この少女の能力はね……その因果律をねじ曲げてしまえるんだ。\n' +
        '正確に言うなら、自分が求める「結果」になるよう、\n' +
        '「その原因となった事象」を改変してしまう能力と言った方が正しいな。\n' +
        'そして、その「因果律改変」のせいで、世界は大きく変化してしまうんだ。\n' +
        'すごい能力だと思わないか？\n' +
        'とはいえ、これは同時に危険すぎる能力でもある。\n' +
        '佐久間たちが、この子を眠らせたままずっと拘束していた理由も分かるというものだ。\n' +
        'でもね、僕はこの子の素敵な使い方を思いついたよ。\n' +
        'ほら、キミや宮代くんのせいで僕はひどい目にあっただろう？\n' +
        'だからもう一度、2009年の渋谷地震の時点から因果の改変を――',
    // CL_IBG004A.png
    379:
        'Cool-Cat PRESS 1997 7.31 Vol.145\n' +
        '注目ブランドから最前線スタイルまで夏の大攻略！\n' +
        'Cover Story 海山さやか\n' +
        '大増7P はーとふる幼女特集 頭を撫でよう\n' +
        '夏の誘惑 渋谷界隈発！ 1997年ボクらの脱童！\n' +
        'アナタの理想の彼女 〜アナタが本気でオトすべき女の子〜\n' +
        'デート＆ホテル必勝術',
    // CL_IBG005A.png
    380:
        '2009年9月7日 「ニュージェネの狂気／集団ダイブ」\n' +
        '2015年9月7日 「こっち見んなー！」\n' +
        '2009年9月19日 「ニュージェネの狂気／妊娠男」\n' +
        '2015年9月19日 「音漏れてん」\n' +
        '2009年9月29日 「ニュージェネの狂気／張り付け」\n' +
        '2015年9月29日 「回転ジェット」\n' +
        '2009年10月10日 「ニュージェネの狂気／ヴァンパイ屋」\n' +
        '2015年10月10日 「ごっつァンデス」\n' +
        '2009年10月23日 「ニュージェネの狂気／ノータリン」\n' +
        '2009年10月28日 「ニュージェネの狂気／美味い手」\n' +
        '2009年11月4日 「ニュージェネの狂気／DQNパズル」',
    // CL_IBG007A.png (Hinae's play script)
    382:
        '母「さあ、帰りますよ雛絵」\n' +
        '雛絵ちゃん「いやです。私帰りたくありません」\n' +
        'その時、ふたりの前に立ちはだかる宮代先輩。\n' +
        '宮代先輩「待ってください、お母さま」\n' +
        '母「私を母と呼ぶあなたはいったい何者？」\n' +
        '宮代先輩「私めが奥様の御息女、雛絵嬢と結婚を前提としてお付き合いさせていただいている宮代拓留でございます」\n' +
        '母「結婚を前提ですって？」\n' +
        '宮代先輩「はい。僕は雛絵さんは僕にとってまるで空から舞い降りた天使のような存在です。ですから、僕たちの交際を認めていただけないでしょうか、お母さま」\n' +
        '母「まあ（絶句）」\n' +
        '宮代先輩「そしてゆくゆくはお嬢さんを僕にください」\n' +
        '宮代先輩、深々と頭を下げて。\n' +
        '母「そこまでおっしゃるのなら。宜ござんす、差し上げましょう」\n' +
        '宮代先輩「本当ですか！？」\n' +
        '雛絵ちゃん「宮代先輩！」\n' +
        '宮代先輩「雛絵さんっ！」\n' +
        '母「（泣いて）よよよよ」\n' +
        '□母が強引に連れて帰ろうとした場合\n' +
        '母「さあ、雛絵。一緒に帰るわよ」\n' +
        '雛絵ちゃん「いやよ、私は先輩と一緒にいたいの。だから帰らない」\n' +
        '宮代先輩「待ってください、お母さん」\n' +
        '母「あなたにお母さんと呼ばれる筋合いなんてないわ。そもそもあなた、うちの大事な娘をたぶらかすなんて、あなたいったいどういうつもり？」\n' +
        '宮代先輩「僕はただ、彼女のことが好きなだけです。この気持ちは誰にもとめられない。たとえお母さんでも」',
    // CL_IBG011A.png
    386:
        '校内恋愛禁止!!!\n' +
        '自分の大切な未来のために……\n' +
        '学生は勉強や部活に集中しよう!!\n' +
        '碧朋学園生徒会',
    // CL_IBG012A.png
    387:
        '校内恋愛禁止令 投票結果\n' +
        '賛成 258票 / 反対 242票 / 白票 13票\n' +
        '碧朋学園生徒会',
    // CL_IBG017A.png
    392:
        'このあと尾上世莉架さんが、ヒロインとしてはあまりにも可哀想な行動とセリフの数々を連発するので\n' +
        '一部、自主規制とさせていただきます。',
    // CL_IBG018A.png (Hana's email)
    393:
        '香月華\n' +
        '件名：相談がある\n' +
        '体育倉庫に来て。必ず一人で。他の人には秘密。',
    // CL_IBG025A.png
    401:
        'ニコニヤ生放送：GINZA\n' +
        'MOMONEの『ゆっくりしていってね♪』\n' +
        'TAG：MOMONE アイドル 口パクで歌ってみた 音漏れてる\n' +
        'コメント：こーんばーんわぁー / 8888888888 / かわうぃぃぃぃぃぃぃ / パクパクー / ゆっくりしていってね♪',
    // CL_IBG026A.png
    402:
        'ニコニヤ生放送：GINZA\n' +
        'ふたりのミルフィーユ\n' +
        'コメント：ぼぼぼ僕のも！ / エロいwww / ぺろぺろぺろぺろ / ガルガリくんwww / ガルガリくんになりたい / たれちゃう / これが天然か…',
    // CL_IBG027A.png
    403:
        'ニコニヤ生放送：GINZA\n' +
        'ふたりのミルフィーユ\n' +
        'コメント：ハァハァ(;´Д`) / いいぞもっとやれ / wwwwwww / 透けてる / 見えそう / ユウちゃん',
    // CL_IBG028A.png
    404:
        'ニコニヤ生放送：GINZA\n' +
        'ふたりのミルフィーユ\n' +
        'コメント：おおwwww / かわええぇ / ユウちゃんカメラ見て / 中学生？ / hshs / 88888 / もっとやってもええんやで',
    // CL_IBG029A.png
    405: SHIBUYA_NIUZ_TEXT,
    // CL_IBG030Ab.png (@channel part.3)
    407:
        '【アイドル】ミルフィーユおいしいれす part.3\n' +
        '525: あの素朴なところがいい\n' +
        '526: ふたりともスレてないよな\n' +
        '527: おまいらどっち派？\n' +
        '528: 俺はユイちゃん派 元気なところがいい\n' +
        '529: 俺はユウちゃんだな。あの天然には癒される\n' +
        '530: 俺もユウちゃん派\n' +
        '531: 僕は神川新月ちゃん\n' +
        '532: てか、ふたりともどこの学校だろ。話聞いてると東京っぽいけど\n' +
        '533: 学校聞いてどうすんだよキモオタ\n' +
        '534: >>532 ストーカー乙\n' +
        '535: おまわりさんこのひとです\n' +
        '536: おさわりまん(ry\n' +
        '537: つか、これ以上人気にならないでほしい\n' +
        '538: わかる。\n' +
        '539: >>537 僕だけの『ミルフィーユ』でいて欲しいとか思ってんだろ マジキモ過ぎる これだからキモオタは\n' +
        '531: ユイちゃんペロペロ',
    // CL_IBG031Ab.png (@channel part.5)
    410:
        '【アイドル】ミルフィーユおいしいれす part.5\n' +
        '74: 昨日の配信もよかった\n' +
        '75: ユイちゃんなら俺の隣で寝てるよ\n' +
        '76: >>76 タヒね\n' +
        '77: そういや、今日の配信でユウちゃんがヒカリオとか言ってたな\n' +
        '78: 言ってた言ってた\n' +
        '79: 学校の帰りってことは、学校は渋谷？\n' +
        '80: だからそれ聞いてどうすんだよボケ\n' +
        '81: ファンだったら知りたいと思うのが普通でしょ\n' +
        '82: 握手会はまだでつか？\n' +
        '83: 普通じゃねーよカス\n' +
        '84: 渋谷ってことは、翠明？\n' +
        '85: 碧朋かも\n' +
        '86: あー\n' +
        '87: おい、おまいら、凸んなよ\n' +
        '88: 中等部？\n' +
        '89: 中等部だろ。前に言ってた。\n' +
        '90: 前っていつだよ？\n' +
        '91: >>90 新参乙\n' +
        '92: >>91 古参乙\n' +
        '93: ゆいちゃんのくつしたhshsしたい\n' +
        '94: 今北産業\n' +
        '95: ミルフィーユ / 翠明か碧朋の中等部 / 新参が古参のくつしたhshs',
    // CL_IBG033A.png
    413: SHIBUYA_NIUZ_TEXT,
    // CL_IBG034A.png
    414:
        'ニコニヤ生放送：GINZA\n' +
        '渡部友昭のトゥディズニュース\n' +
        'TAG：一般(その他) ニュース 渡部 なんかむかつく顔 ガセ 渡部氏ね ペテン CC症候群\n' +
        'コメント：渡部さん / 誰？？？ / クソワロタw / wwwwwwwww / 顔w / ごっつぁんですw / ひでぇw',
};

// ============================================================================
// Transcribed Corkboard MapSystem Case Cards (system.mpk ID 18: MAPPARTS.png)
// PoolSpriteTable[poolId][poolType] -> spriteId >= 1000 => MapPartsArticle[spriteId - 1000]
// ============================================================================
const MAP_POOL_SPRITE_TABLE = [
    [0, 1, 2, 1000],     // poolId 0 -> Article #0 (01 こっちみんなー)
    [3, 4, 5, 1001],     // poolId 1 -> Article #1 (02 音漏れてん)
    [6, 7, 8, 1002],     // poolId 2 -> Article #2 (03 回転ジェット)
    [9, 10, 11, 1003],   // poolId 3 -> Article #3 (04 ごっつァンデス)
    [10, 255, 255, 255],
    [12, 255, 255, 255],
    [13, 255, 255, 255],
    [14, 255, 255, 255],
    [15, 255, 255, 255],
    [16, 255, 255, 255],
    [17, 255, 255, 255],
];

const MAP_ARTICLE_TEXT = {
    0:
        '■01 こっちみんなー 事件概要\n' +
        '被害者　大谷悠馬(21)無職\n' +
        '事件現場　渋谷区神南○－○－○ シャルマン神南マンションズ 401号室\n' +
        '・詳細\n' +
        'ニコニヤ動画の人気実況屋がいたが、実況中にかじったチーズが消費期限切れのためにカビが生えていたのに気づかなかったため、途中で気分が悪くなって、\n' +
        '実況中に大リバースする姿をさらしてしまった件。リバースしながら『こっち見んなー！』と怒鳴ったことから、この事件名になった。',
    1:
        '■02 音漏れてん 事件概要\n' +
        '被害者　高柳桃寧(20)フリーター\n' +
        '事件現場　渋谷区神泉○－○－○山手通り沿い路上\n' +
        '・詳細\n' +
        '『歌ってみた』の人気アイドル的な歌い手が路上ライブを決行。途中まではよかったが、\n' +
        'とある曲の難しいパート部分がうまく歌えず、口も開いていなかった……にも関わらず、伴奏には見事に歌が乗っていたため、彼女の路上ライブが全て口パクだったことが知れ渡ってしまった。\n' +
        '事件の名前は、その時彼女が口走った\n' +
        '『ちゃうねん、ちゃうねん！ どっかから違う曲の音が漏れてん！』という言葉からである。',
    2:
        '■03 回転ジェット 事件概要\n' +
        '被害者　柿田広宣(22)興進でアルバイト\n' +
        '事件現場　渋谷区道玄坂○－○－○妖精のダンス\n' +
        '・詳細\n' +
        '事件当日、他にホテルの空きがなく、ラブホに宿泊していた青年がいたが、彼が座っていた回転ベッドが故障しており、スイッチもいじってないのにいきなり超高速回転を始めてしまったというアホな事件。\n' +
        'ベッドの上から激しい勢いでふっとばされた青年は壁に激突して全治３週間の怪我をおった。\n' +
        'この恐怖の回転ベッド事件は、当時、某遊園地で人気だった大回転ジェットコースターにちなんで『回転ジェット』と名付けられた。',
    3:
        '■04 ごっつァンデス 事件概要\n' +
        '被害者　渡部友昭(22)ニコニヤニュース記者\n' +
        '事件現場　渋谷区宇田川○－○－○碧朋学園体育館\n' +
        '・詳細\n' +
        '有名ネット記者が、アンデス地方出身のとある若手人気力士のスクープをつかみ、相撲部屋に忍び込んだはいいが……若手の弟子たちに見つかり、アンデス風ちゃんこ鍋（？）を白目をむくほど強引に食べさせられて、ダウンした事件。裁判で、原告側は監禁および強要を主張しているが、相撲部屋としては、ただ単に『客人を、部屋名物のアンデス風大盛りちゃんこでおもてなししただけだ』と言い張っている。\n' +
        'この事件はネット民の間で『ごっつぁんです』とかけて、『ごっつァンデス』事件と名付けられた。',
};

// ============================================================================
// Main initialization
// ============================================================================
const mainModule = Process.enumerateModules()[0];
const isEnglishPatch = detectEnglishPatch();
const characterTable = createCharacterTable(isEnglishPatch);

const recentlySent = new Map();
let choiceQueue = [];
let choiceTimer = null;

let scriptBuffersAddr = null;
let msbBuffersAddr = null;

let scrWorkAddr = null;
let ynGuardZero1Ptr = null;
let ynGuardZero2Ptr = null;
let ynGuardNonZeroPtr = null;
let ynWasActive = false;
let lastYnBg = -1;
let lastYnNode = -1;

let flagWorkAddr = null;
let sfMapEnablePtr = null;
const sentMapArticles = new Set();
let pendingMapArticle = -1;
let mapHoverTimer = null;
let lastMapSelectTs = 0;

function logDebug(msg) {
    if (DEBUG_LOG) console.log('[CCLCC-Impacto] ' + msg);
}

function detectEnglishPatch() {
    try {
        const getCmdLineW = Module.findExportByName('kernel32.dll', 'GetCommandLineW');
        if (!getCmdLineW) return false;
        const fn = new NativeFunction(getCmdLineW, 'pointer', []);
        const cmd = fn().readUtf16String() || '';
        logDebug('CommandLine: ' + cmd);
        return /--patch\s+["']?english\b/i.test(cmd);
    } catch (_) {
        return false;
    }
}

function resolveTarget(target) {
    try {
        const ranges = mainModule.enumerateRanges('--x');
        for (const range of ranges) {
            const matches = Memory.scanSync(range.base, range.size, target.pattern);
            if (matches.length > 0) {
                logDebug(
                    target.name +
                    ' matched AOB at ' + matches[0].address +
                    ' (RVA 0x' + matches[0].address.sub(mainModule.base).toString(16) + ')'
                );
                return matches[0].address;
            }
        }
    } catch (e) {
        logDebug('AOB scan error for ' + target.name + ': ' + e);
    }

    if (target.rva) {
        const fallback = mainModule.base.add(target.rva);
        try {
            const firstByte = parseInt(target.pattern.slice(0, 2), 16);
            if (fallback.readU8() === firstByte) {
                console.log('[CCLCC-Impacto] ' + target.name + ' using fallback RVA 0x' + target.rva.toString(16));
                return fallback;
            }
        } catch (_) {}
    }

    return null;
}

function resolveBufferGlobals(getIpAddr) {
    try {
        const disp1 = getIpAddr.add(7).readS32();
        const disp2 = getIpAddr.add(18).readS32();
        scriptBuffersAddr = getIpAddr.add(11).add(disp1);
        msbBuffersAddr = getIpAddr.add(22).add(disp2);
        logDebug('ScriptBuffers = ' + scriptBuffersAddr + ', MsbBuffers = ' + msbBuffersAddr);
        return true;
    } catch (e) {
        console.error('[CCLCC-Impacto] Failed to resolve buffer globals: ' + e);
        return false;
    }
}

function getStringPointer(bufferId, ipOffset, useMsb) {
    if (bufferId < 0 || bufferId >= 16) return null;
    const table = useMsb ? msbBuffersAddr : scriptBuffersAddr;
    if (!table || table.isNull()) return null;

    try {
        const entry = table.add(bufferId * 16);
        const bufBase = entry.readPointer();
        if (bufBase.isNull()) return null;

        const strPtr = bufBase.add(ipOffset);
        const range = Process.findRangeByAddress(strPtr);
        if (!range || range.protection.indexOf('r') < 0) return null;
        return strPtr;
    } catch (_) {
        return null;
    }
}

function emitText(key, text, windowMs) {
    if (!text) return;
    const now = Date.now();
    const dedupe = windowMs !== undefined ? windowMs : DUPLICATE_WINDOW_MS;
    const last = recentlySent.get(key) || 0;
    if (now - last < dedupe) return;
    recentlySent.set(key, now);

    if (recentlySent.size > 256) {
        for (const [k, ts] of recentlySent) {
            if (now - ts > 30000) recentlySent.delete(k);
        }
    }

    sendText(text);
}

function resolveYesNoGuards(ynUpdateAddr) {
    try {
        // +0x36: 48 63 05 <disp32>  movsxd rax, [g1]  (must be 0)
        // +0x3D: 48 8D 35 <disp32>  lea rsi, [ScrWork]
        // +0x4E: 48 63 05 <disp32>  movsxd rax, [g2]  (must be 0)
        // +0x5F: 48 63 05 <disp32>  movsxd rax, [g3]  (SW_YESNO_PRI, must be != 0)
        if (
            ynUpdateAddr.add(0x36).readU8() === 0x48 &&
            ynUpdateAddr.add(0x37).readU8() === 0x63 &&
            ynUpdateAddr.add(0x3D).readU8() === 0x48 &&
            ynUpdateAddr.add(0x3E).readU8() === 0x8D &&
            ynUpdateAddr.add(0x4E).readU8() === 0x48 &&
            ynUpdateAddr.add(0x5F).readU8() === 0x48
        ) {
            ynGuardZero1Ptr = ynUpdateAddr.add(0x3D).add(ynUpdateAddr.add(0x39).readS32());
            scrWorkAddr = ynUpdateAddr.add(0x44).add(ynUpdateAddr.add(0x40).readS32());
            ynGuardZero2Ptr = ynUpdateAddr.add(0x55).add(ynUpdateAddr.add(0x51).readS32());
            ynGuardNonZeroPtr = ynUpdateAddr.add(0x66).add(ynUpdateAddr.add(0x62).readS32());
            logDebug('Resolved YesNo guards: ScrWork=' + scrWorkAddr + ', priIdxPtr=' + ynGuardNonZeroPtr);
            return true;
        }
    } catch (e) {
        logDebug('Failed to resolve YesNo guards: ' + e);
    }
    return false;
}

function isYesNoActive(self) {
    if (!self || self.isNull()) return false;
    // YesNoTrigger::Update early-returns if DispBg (+0x29D) == 0
    if (self.add(0x29D).readU8() === 0) return false;
    if (scrWorkAddr && ynGuardZero1Ptr && ynGuardZero2Ptr && ynGuardNonZeroPtr) {
        const i1 = ynGuardZero1Ptr.readS32();
        if (scrWorkAddr.add(i1 * 4).readS32() !== 0) return false;
        const i2 = ynGuardZero2Ptr.readS32();
        if (scrWorkAddr.add(i2 * 4).readS32() !== 0) return false;
        const i3 = ynGuardNonZeroPtr.readS32();
        if (scrWorkAddr.add(i3 * 4).readS32() === 0) return false;
    }
    return true;
}

function resolveMapFlagGlobals(mapUpdateAddr) {
    try {
        // +0x25: 8B 0D <disp32>  mov ecx, [SF_MAPENABLE]
        // +0x2B: E8 <rel32>      call GetFlag
        if (
            mapUpdateAddr.add(0x25).readU8() === 0x8B &&
            mapUpdateAddr.add(0x26).readU8() === 0x0D &&
            mapUpdateAddr.add(0x2B).readU8() === 0xE8
        ) {
            sfMapEnablePtr = mapUpdateAddr.add(0x2B).add(mapUpdateAddr.add(0x27).readS32());
            const getFlagAddr = mapUpdateAddr.add(0x30).add(mapUpdateAddr.add(0x2C).readS32());
            // Inside GetFlag: +0x10: 48 8D 0D <disp32>  lea rcx, [FlagWork]
            if (
                getFlagAddr.add(0x10).readU8() === 0x48 &&
                getFlagAddr.add(0x11).readU8() === 0x8D &&
                getFlagAddr.add(0x12).readU8() === 0x0D
            ) {
                flagWorkAddr = getFlagAddr.add(0x17).add(getFlagAddr.add(0x13).readS32());
                logDebug('Resolved Map flags: FlagWork=' + flagWorkAddr + ', sfMapEnablePtr=' + sfMapEnablePtr);
                return true;
            }
        }
    } catch (e) {
        logDebug('Failed to resolve Map flag globals: ' + e);
    }
    return false;
}

function isMapEnabled() {
    if (!flagWorkAddr || !sfMapEnablePtr) return true;
    try {
        const flagIdx = sfMapEnablePtr.readS32();
        if (flagIdx < 0) return false;
        const byteVal = flagWorkAddr.add(flagIdx >>> 3).readU8();
        return (byteVal & (1 << (flagIdx & 7))) !== 0;
    } catch (_) {
        return true;
    }
}

function resetMapBoardSession() {
    if (mapHoverTimer !== null) {
        clearTimeout(mapHoverTimer);
        mapHoverTimer = null;
    }
    pendingMapArticle = -1;
    sentMapArticles.clear();
}

function getMapPoolArticleId(mapSelf, poolIdx) {
    if (!mapSelf || mapSelf.isNull() || poolIdx < 0 || poolIdx >= 20) return -1;
    try {
        const slot = mapSelf.add(poolIdx * 0x338);
        const poolId = slot.readS32();
        const poolType = slot.add(4).readS32();
        if (poolId < 0 || poolId >= MAP_POOL_SPRITE_TABLE.length) return -1;
        if (poolType < 0 || poolType >= 4) return -1;
        const spriteId = MAP_POOL_SPRITE_TABLE[poolId][poolType];
        if (spriteId >= 1000) return spriteId - 1000;
    } catch (_) {}
    return -1;
}

function emitMapArticleIfNew(articleId) {
    if (articleId < 0) return;
    const text = MAP_ARTICLE_TEXT[articleId];
    if (!text) return;
    if (MAP_SEND_ONCE_PER_BOARD && sentMapArticles.has(articleId)) return;
    sentMapArticles.add(articleId);
    logDebug('Map Article #' + articleId);
    emitText('map:' + articleId, text, 5000);
}

function queueChoice(text) {
    if (!text) return;
    if (choiceQueue.indexOf(text) === -1) {
        choiceQueue.push(text);
    }
    if (choiceTimer !== null) clearTimeout(choiceTimer);
    choiceTimer = setTimeout(() => {
        choiceTimer = null;
        if (choiceQueue.length === 0) return;
        const combined = choiceQueue.join('\n');
        choiceQueue = [];
        sendText(combined);
    }, CHOICE_BATCH_MS);
}

// ============================================================================
// Install hooks
// ============================================================================
(function init() {
    console.log('[CCLCC-Impacto] v' + VERSION + ' attaching to ' + mainModule.name + ' (' + (isEnglishPatch ? 'EN patch' : 'JP') + ')');

    const getIpAddr = resolveTarget(TARGETS.getIp);
    if (!getIpAddr || !resolveBufferGlobals(getIpAddr)) {
        console.error('[CCLCC-Impacto] Could not locate Sc3VmThread::GetIp; aborting.');
        return;
    }

    // 1. Main dialogue hook
    const addStringAddr = resolveTarget(TARGETS.dialogueAddString);
    if (!addStringAddr) {
        console.error('[CCLCC-Impacto] Could not locate DialoguePage::AddString; aborting.');
        return;
    }

    Interceptor.attach(addStringAddr, {
        onEnter(args) {
            try {
                const thread = args[1];
                if (thread.isNull()) return;
                const bufferId = thread.add(0x24).readU32();
                const ipOffset = thread.add(0x34).readU32();
                const useMsb = thread.add(0x11C).readU8() !== 0;

                const strPtr = getStringPointer(bufferId, ipOffset, useMsb);
                if (!strPtr) return;

                const decoded = decodeSc3String(strPtr);
                logDebug('Dialogue [' + bufferId + ':0x' + ipOffset.toString(16) + '] ' + decoded);
                emitText('dlg:' + (useMsb ? 1 : 0) + ':' + bufferId + ':' + ipOffset, decoded);

                // Reset corkboard session once the map has closed and normal dialogue resumes
                if (sentMapArticles.size > 0 && !isMapEnabled()) {
                    resetMapBoardSession();
                }
            } catch (e) {
                logDebug('Dialogue hook error: ' + e);
            }
        },
    });
    console.log('[CCLCC-Impacto] Hooked DialoguePage::AddString @ ' + addStringAddr);

    // 2. Choice menu hook
    if (HOOK_CHOICES) {
        const addChoiceAddr = resolveTarget(TARGETS.selectionAddChoice);
        if (addChoiceAddr) {
            Interceptor.attach(addChoiceAddr, {
                onEnter(args) {
                    try {
                        const ctx = args[1];
                        if (ctx.isNull()) return;
                        const bufferId = ctx.add(0x10).readU32();
                        const ipOffset = ctx.add(0x14).readU32();

                        const strPtr = getStringPointer(bufferId, ipOffset, false);
                        if (!strPtr) return;

                        const decoded = decodeSc3String(strPtr);
                        logDebug('Choice [' + bufferId + ':0x' + ipOffset.toString(16) + '] ' + decoded);
                        queueChoice(decoded);
                    } catch (e) {
                        logDebug('Choice hook error: ' + e);
                    }
                },
            });
            console.log('[CCLCC-Impacto] Hooked SelectionMenu::AddChoice @ ' + addChoiceAddr);
        } else {
            console.warn('[CCLCC-Impacto] SelectionMenu::AddChoice not found (choices disabled).');
        }
    }

    // 3. TIPS description hook (resolved uniquely from TipsMenu::CCLCC callsite)
    if (HOOK_TIPS) {
        let tipsSetAddr = null;
        const callsite = resolveTarget(TARGETS.tipsCallsite);
        if (callsite) {
            try {
                const off = TARGETS.tipsCallsite.callOffset;
                const rel = callsite.add(off + 1).readS32();
                tipsSetAddr = callsite.add(off + 5).add(rel);
            } catch (_) {}
        }
        if (!tipsSetAddr) tipsSetAddr = mainModule.base.add(0x043DE0);

        if (tipsSetAddr) {
            Interceptor.attach(tipsSetAddr, {
                onEnter(args) {
                    try {
                        const thread = args[1];
                        if (thread.isNull()) return;
                        const bufferId = thread.add(0x24).readU32();
                        const ipOffset = thread.add(0x34).readU32();
                        const useMsb = thread.add(0x11C).readU8() !== 0;

                        const strPtr = getStringPointer(bufferId, ipOffset, useMsb);
                        if (!strPtr) return;

                        const decoded = decodeSc3String(strPtr);
                        logDebug('Tip [' + bufferId + ':0x' + ipOffset.toString(16) + '] ' + decoded);
                        emitText('tip:' + (useMsb ? 1 : 0) + ':' + bufferId + ':' + ipOffset, decoded);
                    } catch (e) {
                        logDebug('Tips hook error: ' + e);
                    }
                },
            });
            console.log('[CCLCC-Impacto] Hooked TipsPage::SetString @ ' + tipsSetAddr);
        }
    }

    // 4. Yes/No Trigger hook (YNTRG_BG0..3 questions & result cards)
    if (HOOK_YESNO_TRIGGER) {
        const ynStartAddr = resolveTarget(TARGETS.yesNoStart);
        const ynUpdateAddr = resolveTarget(TARGETS.yesNoUpdate);
        if (ynStartAddr) {
            Interceptor.attach(ynStartAddr, {
                onEnter(args) {
                    try {
                        const bgIndex = args[1].toInt32();
                        ynWasActive = false;
                        lastYnBg = bgIndex;
                        lastYnNode = -1;
                        const title = YESNO_TITLES[bgIndex];
                        const q0 = getYesNoNodeText(bgIndex, 0);
                        if (q0) {
                            lastYnNode = 0;
                            const text = title ? (title + '\n' + q0) : q0;
                            logDebug('YesNo Start bg=' + bgIndex + ' q0');
                            emitText('yn:' + bgIndex + ':0', text, 1000);
                        }
                    } catch (e) {
                        logDebug('YesNo Start error: ' + e);
                    }
                },
            });
            console.log('[CCLCC-Impacto] Hooked YesNoTrigger::Start @ ' + ynStartAddr);
        }
        if (ynUpdateAddr) {
            resolveYesNoGuards(ynUpdateAddr);
            Interceptor.attach(ynUpdateAddr, {
                onEnter(args) {
                    this.self = args[0];
                },
                onLeave() {
                    try {
                        if (!isYesNoActive(this.self)) {
                            if (ynWasActive) {
                                ynWasActive = false;
                                lastYnBg = -1;
                                lastYnNode = -1;
                            }
                            return;
                        }
                        ynWasActive = true;

                        const state = this.self.add(0x2A1).readU8();
                        // State 3 = active question waiting for Yes/No, State 6 = final result box
                        if (state !== 3 && state !== 6) return;

                        const bgIndex = this.self.add(0x2A3).readU8();
                        const nodeIndex = this.self.add(0x298).readS32();
                        if (bgIndex === lastYnBg && nodeIndex === lastYnNode) return;

                        lastYnBg = bgIndex;
                        lastYnNode = nodeIndex;
                        const text = getYesNoNodeText(bgIndex, nodeIndex);
                        if (text) {
                            logDebug('YesNo Node bg=' + bgIndex + ' idx=' + nodeIndex + ' state=' + state);
                            emitText('yn:' + bgIndex + ':' + nodeIndex, text, 1000);
                        }
                    } catch (e) {
                        logDebug('YesNo Update error: ' + e);
                    }
                },
            });
            console.log('[CCLCC-Impacto] Hooked YesNoTrigger::Update @ ' + ynUpdateAddr);
        }
    }

    // 5. Corkboard MapSystem case card hook (SELECT THIS cursor)
    if (HOOK_MAP_BOARD) {
        const mapUpdAddr = resolveTarget(TARGETS.mapSystemUpdate);
        if (mapUpdAddr) resolveMapFlagGlobals(mapUpdAddr);

        const mapSelectAddr = resolveTarget(TARGETS.mapPoolSelect);
        if (mapSelectAddr) {
            Interceptor.attach(mapSelectAddr, {
                onEnter(args) {
                    this.self = args[0];
                    this.mode = args[1].toInt32();
                    this.prevHoverIdx = -1;
                    if (this.mode === 0 && !this.self.isNull()) {
                        try {
                            this.prevHoverIdx = this.self.add(0x5128).readS32();
                        } catch (_) {}
                    }
                },
                onLeave(retval) {
                    try {
                        if (this.mode !== 0 || !this.self || this.self.isNull()) return;

                        const now = Date.now();
                        if (lastMapSelectTs > 0 && now - lastMapSelectTs > 60000) {
                            resetMapBoardSession();
                        }
                        lastMapSelectTs = now;

                        const confirmed = (retval.toInt32() & 1) !== 0;
                        if (confirmed) {
                            if (mapHoverTimer !== null) {
                                clearTimeout(mapHoverTimer);
                                mapHoverTimer = null;
                            }
                            pendingMapArticle = -1;
                            // If user clicked a card faster than MAP_HOVER_DEBOUNCE_MS, still emit it once
                            const clickedArticle = getMapPoolArticleId(this.self, this.prevHoverIdx);
                            if (clickedArticle >= 0) {
                                emitMapArticleIfNew(clickedArticle);
                            }
                            return;
                        }

                        const hoverIdx = this.self.add(0x5128).readS32();
                        const articleId = getMapPoolArticleId(this.self, hoverIdx);
                        if (articleId === pendingMapArticle) return;

                        if (mapHoverTimer !== null) {
                            clearTimeout(mapHoverTimer);
                            mapHoverTimer = null;
                        }
                        pendingMapArticle = articleId;

                        if (articleId < 0) return;
                        if (MAP_SEND_ONCE_PER_BOARD && sentMapArticles.has(articleId)) return;

                        const targetArticle = articleId;
                        mapHoverTimer = setTimeout(() => {
                            mapHoverTimer = null;
                            if (pendingMapArticle === targetArticle) {
                                emitMapArticleIfNew(targetArticle);
                            }
                        }, MAP_HOVER_DEBOUNCE_MS);
                    } catch (e) {
                        logDebug('MapPoolSelect hook error: ' + e);
                    }
                },
            });
            console.log('[CCLCC-Impacto] Hooked MapSystem::MapPoolSelect @ ' + mapSelectAddr);
        } else {
            console.warn('[CCLCC-Impacto] MapSystem::MapPoolSelect not found (corkboard disabled).');
        }
    }

    // 6. Text-bearing BG/CG/Letter/Phone/Thread image hook (resolved from InstBGload callsite)
    if (HOOK_BG_IMAGES) {
        let bgLoadAddr = null;
        const bgSite = resolveTarget(TARGETS.bgLoadCallsite);
        if (bgSite) {
            try {
                const off = TARGETS.bgLoadCallsite.callOffset;
                const rel = bgSite.add(off + 1).readS32();
                bgLoadAddr = bgSite.add(off + 5).add(rel);
            } catch (_) {}
        }
        if (!bgLoadAddr) bgLoadAddr = mainModule.base.add(0x02B230);

        if (bgLoadAddr) {
            Interceptor.attach(bgLoadAddr, {
                onEnter(args) {
                    this.bgId = args[1].toInt32();
                },
                onLeave(retval) {
                    try {
                        if ((retval.toInt32() & 1) === 0) return;
                        const text = BG_TEXT_MAP[this.bgId];
                        if (!text) return;
                        logDebug('BG text id=' + this.bgId);
                        emitText('bg:' + this.bgId, text, BG_DUPLICATE_WINDOW_MS);
                    } catch (e) {
                        logDebug('BG hook error: ' + e);
                    }
                },
            });
            console.log('[CCLCC-Impacto] Hooked Bg2D::LoadAsync @ ' + bgLoadAddr);
        } else {
            console.warn('[CCLCC-Impacto] Bg2D::LoadAsync not found (BG image text disabled).');
        }
    }
})();

// ============================================================================
// SC3 String Decoder (matches Impacto StringToken::Read + CCLCC charset)
// ============================================================================
function decodeSc3String(start) {
    let address = start;
    let consumed = 0;

    let inSpeaker = false;
    let inRubyBase = false;
    let inRubyText = false;

    let speaker = '';
    let body = '';
    let rubyBase = '';
    let rubyText = '';

    while (consumed < MAX_STRING_BYTES) {
        const code = address.readU8();
        if (code === 0xFF) break;

        if (code >= 0x80) {
            const low = address.add(1).readU8();
            const index = ((code & 0x7F) << 8) | low;
            const ch = characterTable[index] || '';
            if (inSpeaker) speaker += ch;
            else if (inRubyBase) rubyBase += ch;
            else if (inRubyText) rubyText += ch;
            else body += ch;

            address = address.add(2);
            consumed += 2;
            continue;
        }

        address = address.add(1);
        consumed++;

        if (code === 0x00) {
            if (!inSpeaker && !inRubyBase && !inRubyText) {
                body += '\n';
            }
        } else if (code === 0x01) {
            inSpeaker = true;
        } else if (code === 0x02) {
            inSpeaker = false;
        } else if (code === 0x04 || code === 0x15) {
            const next = skipExpressionPointer(address);
            consumed += next.sub(address).toInt32();
            address = next;
        } else if (
            code === 0x0C ||
            code === 0x11 ||
            code === 0x12 ||
            code === 0x13 ||
            code === 0x16
        ) {
            address = address.add(2);
            consumed += 2;
        } else if (code === 0x09) {
            inRubyBase = true;
            inRubyText = false;
            rubyBase = '';
            rubyText = '';
        } else if (code === 0x0A) {
            inRubyBase = false;
            inRubyText = true;
        } else if (code === 0x0B) {
            inRubyBase = false;
            inRubyText = false;
            const formatted =
                SHOW_FURIGANA && rubyText.length > 0
                    ? rubyBase + '(' + rubyText + ')'
                    : rubyBase;
            if (inSpeaker) speaker += formatted;
            else body += formatted;
        } else if (code === 0x20) {
            body += 'LastName';
            address = address.add(1);
            consumed++;
        } else if (code === 0x21) {
            body += 'FirstName';
            address = address.add(1);
            consumed++;
        }
    }

    if (inRubyBase || inRubyText) {
        body +=
            SHOW_FURIGANA && rubyText.length > 0
                ? rubyBase + '(' + rubyText + ')'
                : rubyBase;
    }

    const cleanSpeaker = speaker.replace(/^[ \u3000]+|[ \u3000]+$/g, '');
    const cleanBody = body
        .replace(/[ \u3000]+\n/g, '\n')
        .replace(/^\n+|\n+$/g, '')
        .replace(/[ \u3000]+$/g, '')
        .replace(/^[ \u3000]+/g, '');

    if (cleanSpeaker.length > 0 && cleanBody.length > 0) {
        return cleanSpeaker + SPEAKER_SEPARATOR + cleanBody;
    }
    return cleanBody || cleanSpeaker;
}

function skipExpressionPointer(start) {
    let address = start;
    if (address.readU8() === 0) return address.add(1);

    let guard = 0;
    do {
        const token = address.readU8();
        if ((token & 0x80) === 0) {
            address = address.add(2);
        } else {
            switch (token & 0x60) {
                case 0x00: address = address.add(2); break;
                case 0x20: address = address.add(3); break;
                case 0x40: address = address.add(4); break;
                case 0x60: address = address.add(6); break;
            }
        }
        if (++guard > 256) break;
    } while (address.readU8() !== 0);

    return address.add(1);
}

// ============================================================================
// CCLCC Charset Table (8000 entries, matching profiles/cclcc/charset.lua)
// ============================================================================
function createCharacterTable(englishMode) {
    const charset = getCclccCharset();
    if (charset.length !== 8000) {
        throw new Error('Invalid CCLCC charset length: ' + charset.length);
    }

    const table = new Array(charset.length);
    for (let index = 0; index < charset.length; index++) {
        const ch = charset[index];
        table[index] = decodeCompoundCharacter(ch) || ch;
    }

    if (englishMode) {
        // Exact overrides from patches/english/profiles/cclcc/charset.lua
        table[0] = '\u3000';
        table[63] = ' ';
        const enOverrides = [
            [7488, 'àçéêíïó—–'],
            [7552, "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz/:-!?'.%(),[]‘’“”éêíïó—–"],
            [7680, 'АБВГ ЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвг еёжзийклмнопрстуфхцчшщъыьэюя'],
        ];
        for (const [startIdx, str] of enOverrides) {
            for (let i = 0; i < str.length && startIdx + i < table.length; i++) {
                table[startIdx + i] = str[i];
            }
        }
    }

    return table;
}

function decodeCompoundCharacter(character) {
    const codePoint = character.codePointAt(0);
    if (
        (codePoint >= 0xe007 && codePoint <= 0xe01b) ||
        (codePoint >= 0xe069 && codePoint <= 0xe093) ||
        (codePoint >= 0xe101 && codePoint <= 0xe2ec)
    ) {
        return ' ';
    }
    if (codePoint >= 0xe021 && codePoint <= 0xe067) return '①';

    const compounds = {
        0xe01c: '¹⁸',
        0xe01f: 'キタ',
        0xe020: 'ー',
        0xe068: ',_',
        0xe094: 'ｷﾞ',
        0xe095: 'ョエ',
        0xe096: 'カエ',
        0xe097: 'レ',
        0xe098: '八八',
        0xe099: 'アッ',
        0xe09a: 'ー',
        0xe09b: 'マダ',
        0xe09c: 'ー',
        0xe09d: 'チン',
        0xe09e: 'オワ',
        0xe09f: 'タ',
        0xe0a0: 'キリ',
        0xe0a1: 'ッ',
        0xe0a2: '  ̑  ',
        0xe100: '…',
    };
    return compounds[codePoint];
}

function getCclccCharset() {
    return (
        " 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz　/:-;!?'.@#%~*&`()°^>+<ﾉ･=″$′,[\\]_{|}—ｰéöáàś" +
        "０１２３４５６７８９ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚ、。，．：；？！゛゜‘’“”（）〔〕［］｛｝〈〉《》「」『』【】＜＞〖〗・〜ー♪―ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ①②" +
        "—④—⑥⑦⑧⑨⑩⑪⑫⑬ⁿ²♥₃％–—＿／•βγζημξρστυφχψωÅ√◯´`∣¯Д∥αδεθικλνο" +
        "πヽヾゝゞ〃仝々〆〇＼＋－±×÷＝≠＜＞≦≧∞∴♂♀℃￥＄￠￡％＃＆＊＠§☆★○●◎◇◆□■△▲▽▼※〒→←↑↓〓∈∋⊆⊇⊂⊃∪∩∧∨￢⇒⇔∀∃∠⊥⌒∂∇≡≒≪≫∽∝∵∫∬‰♯♭♪†‡¶あいうえおかがきぎくぐけげこごさざしじすずせぜそぞただちぢつづてでとど" +
        "なにぬねのはばぱひびぴふぶぷへべぺほぼぽまみむめもやゆよらりるれろわゐゑをんアイウエオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂツヅテデトドナニヌネノハバパヒビピフブプヘベペホボポマミムメモヤユヨラリルレロヮワヰヱヲンヴΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟ" +
        "ΠΡΣΤΥΦΧΨΩⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ∮∑∟⊿亜唖娃阿哀愛挨姶逢葵茜穐悪握渥旭葦芦鯵梓圧斡扱宛姐虻飴絢綾鮎或粟袷安庵按暗案闇鞍杏以伊位依偉囲霻夷委威尉惟意慰易椅為畏異移維緯胃萎衣謂違遺医井亥域育郁磯一壱溢逸稲茨芋鰯允印咽員因姻引飲淫胤蔭院陰隠韻吋右宇烏羽迂" +
        "渦嘘唄欝蔚鰻姥厩浦瓜閏噂云運雲荏餌叡営嬰影映曳栄永泳洩瑛盈穎頴英衛詠鋭液疫益駅悦謁越閲榎厭円園堰奄宴延怨掩援沿演炎焔煙燕猿縁艶苑薗遠鉛鴛塩於汚甥凹央奥往応押旺横欧殴王翁襖鴬鴎黄岡沖荻億屋憶臆桶牡乙俺卸恩温穏音下化仮何伽価佳加可嘉夏嫁家寡科暇果架歌河火珂禍禾" +
        "稼箇花苛茄荷華菓蝦課嘩貨迦過霞蚊俄峨我牙画臥芽蛾賀雅餓駕介会解回塊壊廻快怪悔恢懐戒拐改魁晦械海灰界皆絵芥蟹開階貝凱劾外咳害崖慨概涯碍蓋街該鎧骸浬馨蛙垣柿蛎鈎劃嚇各廓拡撹格核殻獲確穫覚角赫較郭閣隔革学岳楽額顎掛笠樫橿梶鰍潟割喝恰括活渇滑葛褐轄且鰹叶椛樺鞄株兜" +
        "竃蒲釜鎌噛鴨栢茅萱粥刈苅瓦乾侃冠寒刊勘勧巻喚堪姦完官寛干幹患感慣憾換敢柑桓棺款歓汗漢澗潅環甘監看竿管簡緩缶翰肝艦莞観諌貫還鑑間閑関陥韓館舘丸含岸巌玩癌眼岩翫贋雁頑顔願企伎危喜器基奇嬉寄岐希幾忌揮机旗既期棋棄機帰毅気汽畿祈季稀紀徽規記貴起軌輝飢騎鬼亀偽儀妓宜" +
        "戯技擬欺犠疑祇義蟻誼議掬菊鞠吉吃喫桔橘詰砧杵黍却客脚虐逆丘久仇休及吸宮弓急救朽求汲泣灸球究窮笈級糾給旧牛去居巨拒拠挙渠虚許距鋸漁禦魚亨享京供侠僑兇競共凶協匡卿叫喬境峡強彊怯恐恭挟教橋況狂狭矯胸脅興蕎郷鏡響饗驚仰凝尭暁業局曲極玉桐粁僅勤均巾錦斤欣欽琴禁禽筋緊" +
        "芹菌衿襟謹近金吟銀九倶句区狗玖矩苦躯駆駈駒具愚虞喰空偶寓遇隅串櫛釧屑屈掘窟沓靴轡窪熊隈粂栗繰桑鍬勲君薫訓群軍郡卦袈祁係傾刑兄啓圭珪型契形径恵慶慧憩掲携敬景桂渓畦稽系経継繋罫茎荊蛍計詣警軽頚鶏芸迎鯨劇戟撃激隙桁傑欠決潔穴結血訣月件倹倦健兼券剣喧圏堅嫌建憲懸拳" +
        "捲検権牽犬献研硯絹県肩見謙賢軒遣鍵険顕験鹸元原厳幻弦減源玄現絃舷言諺限乎個古呼固姑孤己庫弧戸故枯湖狐糊袴股胡菰虎誇跨鈷雇顧鼓五互伍午呉吾娯後御悟梧檎瑚碁語誤護醐乞鯉交佼侯候倖光公功効勾厚口向后喉坑垢好孔孝宏工巧巷幸広庚康弘恒慌抗拘控攻昂晃更杭校梗構江洪浩港" +
        "溝甲皇硬稿糠紅紘絞綱耕考肯肱腔膏航荒行衡講貢購郊酵鉱砿鋼閤降項香高鴻剛劫号合壕拷濠豪轟麹克刻告国穀酷鵠黒獄漉腰甑忽惚骨狛込此頃今困坤墾婚恨懇昏昆根梱混痕紺艮魂些佐叉唆嵯左差査沙瑳砂詐鎖裟坐座挫債催再最哉塞妻宰彩才採栽歳済災采犀砕砦祭斎細菜裁載際剤在材罪財冴" +
        "坂阪堺榊肴咲崎埼碕鷺作削咋搾昨朔柵窄策索錯桜鮭笹匙冊刷察拶撮擦札殺薩雑皐鯖捌錆鮫皿晒三傘参山惨撒散桟燦珊産算纂蚕讃賛酸餐斬暫残仕仔伺使刺司史嗣四士始姉姿子屍市師志思指支孜斯施旨枝止死氏獅祉私糸紙紫肢脂至視詞詩試誌諮資賜雌飼歯事似侍児字寺慈持時次滋治爾璽痔磁" +
        "示而耳自蒔辞汐鹿式識鴫竺軸宍雫七叱執失嫉室悉湿漆疾質実蔀篠偲柴芝屡蕊縞舎写射捨赦斜煮社紗者謝車遮蛇邪借勺尺杓灼爵酌釈錫若寂弱惹主取守手朱殊狩珠種腫趣酒首儒受呪寿授樹綬需囚収周宗就州修愁拾洲秀秋終繍習臭舟蒐衆襲讐蹴輯週酋酬集醜什住充十従戎柔汁渋獣縦重銃叔夙宿" +
        "淑祝縮粛塾熟出術述俊峻春瞬竣舜駿准循旬楯殉淳準潤盾純巡遵醇順処初所暑曙渚庶緒署書薯藷諸助叙女序徐恕鋤除傷償勝匠升召哨商唱嘗奨妾娼宵将小少尚庄床廠彰承抄招掌捷昇昌昭晶松梢樟樵沼消渉湘焼焦照症省硝礁祥称章笑粧紹肖菖蒋蕉衝裳訟証詔詳象賞醤鉦鍾鐘障鞘上丈丞乗冗剰城" +
        "場壌嬢常情擾条杖浄状畳穣蒸譲醸錠嘱埴飾拭植殖燭織職色触食蝕辱尻伸信侵唇娠寝審心慎振新晋森榛浸深申疹真神秦紳臣芯薪親診身辛進針震人仁刃塵壬尋甚尽腎訊迅陣靭笥諏須酢図厨逗吹垂帥推水炊睡粋翠衰遂酔錐錘随瑞髄崇嵩数枢趨雛据杉椙菅頗雀裾澄摺寸世瀬畝是凄制勢姓征性成政" +
        "整星晴棲栖正清牲生盛精聖声製西誠誓請逝醒青静斉税脆隻席惜戚斥昔析石積籍績脊責赤跡蹟碩切拙接摂折設窃節説雪絶舌蝉仙先千占宣専尖川戦扇撰栓栴泉浅洗染潜煎煽旋穿箭線繊羨腺舛船薦詮賎践選遷銭銑閃鮮前善漸然全禅繕膳糎噌塑岨措曾曽楚狙疏疎礎祖租粗素組蘇訴阻遡鼠僧創双叢" +
        "倉喪壮奏爽宋層匝惣想捜掃挿掻操早曹巣槍槽漕燥争痩相窓糟総綜聡草荘葬蒼藻装走送遭鎗霜騒像増憎臓蔵贈造促側則即息捉束測足速俗属賊族続卒袖其揃存孫尊損村遜他多太汰詑唾堕妥惰打柁舵楕陀駄騨体堆対耐岱帯待怠態戴替泰滞胎腿苔袋貸退逮隊黛鯛代台大第醍題鷹滝瀧卓啄宅托択拓" +
        "沢濯琢託鐸濁諾茸凧蛸只叩但達辰奪脱巽竪辿棚谷狸鱈樽誰丹単嘆坦担探旦歎淡湛炭短端箪綻耽胆蛋誕鍛団壇倭和話歪賄脇惑枠鷲亙亘鰐詫藁蕨椀弾断暖檀段男談値知地弛恥智池痴稚置致蜘遅馳築畜竹筑蓄逐秩窒茶嫡着中仲宙忠抽昼柱注虫衷註酎鋳駐樗瀦猪苧著貯丁兆凋喋寵帖帳庁弔張彫徴" +
        "懲挑暢朝潮牒町眺聴脹腸蝶調諜超跳銚長頂鳥勅捗直朕沈珍賃鎮陳津墜椎槌追鎚痛通塚栂掴槻佃漬柘辻蔦綴鍔椿潰坪壷嬬紬爪吊釣鶴亭低停偵剃貞呈堤定帝底庭廷弟悌抵挺提梯汀碇禎程締艇訂諦蹄逓邸鄭釘鼎泥摘擢敵滴的笛適鏑溺哲徹撤轍迭鉄典填天展店添纏甜貼転顛点伝殿澱田電兎吐堵塗" +
        "妬屠徒斗杜渡登菟賭途都鍍砥砺努度土奴怒倒党冬凍刀唐塔塘套宕島嶋悼投搭東桃梼棟盗淘湯涛灯燈当痘祷等答筒糖統到董蕩藤討謄豆踏逃透鐙陶頭騰闘働動同堂導憧撞洞瞳童胴萄道銅峠鴇匿得徳涜特督禿篤毒独読栃橡凸突椴届鳶苫寅酉瀞噸屯惇敦沌豚遁頓呑曇鈍奈那内乍凪薙謎灘捺鍋楢馴" +
        "縄畷南楠軟難汝二尼弐迩匂賑肉虹廿日乳入如尿韮任妊忍認濡禰祢寧葱猫熱年念捻撚燃粘乃廼之埜嚢悩濃納能脳膿農覗蚤巴把播覇杷波派琶破婆罵芭馬俳廃拝排敗杯盃牌背肺輩配倍培媒梅楳煤狽買売賠陪這蝿秤矧萩伯剥博拍柏泊白箔粕舶薄迫曝漠爆縛莫駁麦函箱硲箸肇筈櫨幡肌畑畠八鉢溌発" +
        "醗髪伐罰抜筏閥鳩噺塙蛤隼伴判半反叛帆搬斑板氾汎版犯班畔繁般藩販範釆煩頒飯挽晩番盤磐蕃蛮匪卑否妃庇彼悲扉批披斐比泌疲皮碑秘緋罷肥被誹費避非飛樋簸備尾微枇毘琵眉美鼻柊稗匹疋髭彦膝菱肘弼必畢筆逼桧姫媛紐百謬俵彪標氷漂瓢票表評豹廟描病秒苗錨鋲蒜蛭鰭品彬斌浜瀕貧賓頻" +
        "敏瓶不付埠夫婦富冨布府怖扶敷斧普浮父符腐膚芙譜負賦赴阜附侮撫武舞葡蕪部封楓風葺蕗伏副復幅服福腹複覆淵弗払沸仏物鮒分吻噴墳憤扮焚奮粉糞紛雰文聞丙併兵塀幣平弊柄並蔽閉陛米頁僻壁癖碧別瞥蔑箆偏変片篇編辺返遍便勉娩弁鞭保舗鋪圃捕歩甫補輔穂募墓慕戊暮母簿菩倣俸包呆報" +
        "奉宝峰峯崩庖抱捧放方朋法泡烹砲縫胞芳萌蓬蜂褒訪豊邦鋒飽鳳鵬乏亡傍剖坊妨帽忘忙房暴望某棒冒紡肪膨謀貌貿鉾防吠頬北僕卜墨撲朴牧睦穆釦勃没殆堀幌奔本翻凡盆摩磨魔麻埋妹昧枚毎哩槙幕膜枕鮪柾鱒桝亦俣又抹末沫迄侭繭麿万慢満漫蔓味未魅巳箕岬密蜜湊蓑稔脈妙粍民眠務夢無牟矛" +
        "霧鵡椋婿娘冥名命明盟迷銘鳴姪牝滅免棉綿緬面麺摸模茂妄孟毛猛盲網耗蒙儲木黙目杢勿餅尤戻籾貰問悶紋門匁也冶夜爺耶野弥矢厄役約薬訳躍靖柳薮鑓愉愈油癒諭輸唯佑優勇友宥幽悠憂揖有柚湧涌猶猷由祐裕誘遊邑郵雄融夕予余与誉輿預傭幼妖容庸揚揺擁曜楊様洋溶熔用窯羊耀葉蓉要謡踊" +
        "遥陽養慾抑欲沃浴翌翼淀羅螺裸来莱頼雷洛絡落酪乱卵嵐欄濫藍蘭覧利吏履李梨理璃痢裏裡里離陸律率立葎掠略劉流溜琉留硫粒隆竜龍侶慮旅虜了亮僚両凌寮料梁涼猟療瞭稜糧良諒遼量陵領力緑倫厘林淋燐琳臨輪隣鱗麟瑠塁涙累類令伶例冷励嶺怜玲礼苓鈴隷零霊麗齢暦歴列劣烈裂廉恋憐漣煉" +
        "簾練聯蓮連錬呂魯櫓炉賂路露労婁廊弄朗楼榔浪漏牢狼篭老聾蝋郎六麓禄肋録論湾碗腕靕顗顥飯飼餧館馞驎髙髜魵魲鮏鮱鮻鰀鵰鵫鶴鸙黑靃靍靏靑弌丐丕个丱丶丼丿乂乖乘亂亅豫亊舒弍于亞亟亠亢亰亳亶从仍仄仆仂仗仞仭仟价伉佚估佛佝佗佇佶侈侏侘佻佩佰侑佯來侖儘俔俟俎俘俛俑俚俐俤俥" +
        "倚倨倔倪倥倅伜俶倡倩倬俾俯們倆偃假會偕偐偈做偖偬偸傀傚傅傴傲僉僊傳僂僖僞僥僭僣僮價僵儉儁儂儖儕儔儚儡儺儷儼儻儿兀兒兌兔兢竸兩兪兮冀冂囘册冉冏冑冓冕冖冤冦冢冩冪冫决冱冲冰况冽凅凉凛几處凩凭凰凵凾刄刋刔刎刧刪刮刳刹剏剄剋剌剞剔剪剴剩剳剿剽劍劔劒剱劈劑辨辧劬劭劼" +
        "劵勁勍勗勞勣勦飭勠勳勵勸勹匆匈甸匍匐匏匕匚匣匯匱匳匸區卆卅丗卉卍凖卞卩卮夘卻卷厂厖厠厦厥厮厰厶參簒雙叟曼燮叮叨叭叺吁吽呀听吭吼吮雨卯鵜窺丑碓臼吶吩吝呎咏呵咎呟呱呷呰咒呻咀呶咄咐咆哇咢咸咥咬哄哈咨咫哂咤咾咼哘哥哦唏唔哽哮哭哺哢唹啀啣啌售啜啅啖啗唸唳啝喙喀咯喊" +
        "喃喩喇喨嗚嗅嗟嗄嗜嗤嗔嘔嗷嘖嗾嗽嘛嗹噎噐營嘴嘶嘲嘸噫噤嘯噬噪嚆嚀嚊嚠嚔嚏嚥嚮嚶嚴囂嚼囁囃囀囈囎囑囓囗囮囹圀囿圄圉圈國圍圓團圖嗇圜圦圷圸坎圻址坏坩埀垈坡坿垉垓垠垳垤垪垰埃埆埔埒埓堊埖埣堋堙堝塲堡塢塋塰毀塒堽塹墅墹墟墫墺壞墻墸墮壅壓壑壗壙壘壥壜壤壟壯壺壹壻壼壽" +
        "夂夊夐夛梦夥夬夭夲夸夾竒奕奐奎奚奘奢奠奧奬奩奸妁妝佞侫妣妲姆姨姜妍姙姚娥娟娑娜娉娚婀婬婉娵娶婢婪媚媼媾嫋嫂媽嫣嫗嫦嫩嫖嫺嫻嬌嬋嬖嬲嫐嬪嬶嬾孃孅孀孑孕孚孛孥孩孰孳孵學斈孺宀它宦宸寃寇寉寔寐寤實寢寞寥寫寰寶寳尅將專對尓尠尢尨尸尹屁屆屎屓屐屏孱屬屮乢屶屹岌岑岔妛" +
        "岫岻岶岼岷峅岾峇峙峩峽峺峭嶌峪崋崕崗嵜崟崛崑崔崢崚崙崘嵌嵒嵎嵋嵬嵳嵶嶇嶄嶂嶢嶝嶬嶮嶽嶐嶷嶼巉巍巓巒巖巛巫已巵帋帚帙帑帛帶帷幄幃幀幎幗幔幟幢幤幇幵并幺麼广庠廁廂廈廐廏廖廣廝廚廛廢廡廨廩廬廱廳廰廴廸廾弃弉彝彜弋弑弖弩弭弸彁彈彌彎弯彑彖彗彙彡彭彳彷徃徂彿徊很徑徇" +
        "從徙徘徠徨徭徼忖忻忤忸忱忝悳忿怡恠怙怐怩怎怱怛怕怫怦怏怺恚恁恪恷恟恊恆恍恣恃恤恂恬恫恙悁悍惧悃悚悄悛悖悗悒悧悋惡悸惠惓悴忰悽惆悵惘慍愕愆惶惷愀惴惺愃愡惻惱愍愎慇愾愨愧慊愿愼愬愴愽慂慄慳慷慘慙慚慫慴慯慥慱慟慝慓慵憙憖憇憬憔憚憊憑憫憮懌懊應懷懈懃懆憺懋罹懍懦懣" +
        "懶懺懴懿懽懼懾戀戈戉戍戌戔戛戞戡截戮戰戲戳扁扎扞扣扛扠扨扼抂抉找抒抓抖拔抃抔拗拑抻拏拿拆擔拈拜拌拊拂拇抛拉挌拮拱挧挂挈拯拵捐挾捍搜捏掖掎掀掫捶掣掏掉掟掵捫捩掾揩揀揆揣揉插揶揄搖搴搆搓搦搶攝搗搨搏摧摯摶摎攪撕撓撥撩撈撼據擒擅擇撻擘擂擱擧舉擠擡抬擣擯攬擶擴擲擺" +
        "攀擽攘攜攅攤攣攫攴攵攷收攸畋效敖敕敍敘敞敝敲數斂斃變斛斟斫斷旃旆旁旄旌旒旛旙无旡旱杲昊昃旻杳昵昶昴昜晏晄晉晁晞晝晤晧晨晟晢晰暃暈暎暉暄暘暝曁暹曉暾暼曄暸曖曚曠昿曦曩曰曵曷朏朖朞朦朧霸朮朿朶杁朸朷杆杞杠杙杣杤枉杰枩杼杪枌枋枦枡枅枷柯枴柬枳柩枸柤柞柝柢柮枹柎柆" +
        "柧檜栞框栩桀桍栲桎梳栫桙档桷桿梟梏梭梔條梛梃檮梹桴梵梠梺椏梍桾椁棊椈棘椢椦棡椌棍棔棧棕椶椒椄棗棣椥棹棠棯椨椪椚椣椡棆楹楷楜楸楫楔楾楮椹楴椽楙椰楡楞楝榁楪榲榮槐榿槁槓榾槎寨槊槝榻槃榧樮榑榠榜榕榴槞槨樂樛槿權槹槲槧樅榱樞槭樔槫樊樒櫁樣樓橄樌橲樶橸橇橢橙橦橈樸樢" +
        "檐檍檠檄檢檣檗蘗檻櫃櫂檸檳檬櫞櫑櫟檪櫚櫪櫻欅蘖櫺欒欖鬱欟欸欷盜欹飮歇歃歉歐歙歔歛歟歡歸歹歿殀殄殃殍殘殕殞殤殪殫殯殲殱殳殷殼毆毋毓毟毬毫毳毯麾氈氓气氛氤氣汞汕汢汪沂沍沚沁沛汾汨汳沒沐泄泱泓沽泗泅泝沮沱沾沺泛泯泙泪洟衍洶洫洽洸洙洵洳洒洌浣涓浤浚浹浙涎涕濤涅淹渕" +
        "渊涵淇淦涸淆淬淞淌淨淒淅淺淙淤淕淪淮渭湮渮渙湲湟渾渣湫渫湶湍渟湃渺湎渤滿渝游溂溪溘滉溷滓溽溯滄溲滔滕溏溥滂溟潁漑灌滬滸滾漿滲漱滯漲滌漾漓滷澆潺潸澁澀潯潛濳潭澂潼潘澎澑濂潦澳澣澡澤澹濆澪濟濕濬濔濘濱濮濛瀉瀋濺瀑瀁瀏濾瀛瀚潴瀝瀘瀟瀰瀾瀲灑灣炙炒炯烱炬炸炳炮烟烋" +
        "烝烙焉烽焜焙煥煕熈煦煢煌煖煬熏燻熄熕熨熬燗熹熾燒燉燔燎燠燬燧燵燼燹燿爍爐爛爨爭爬爰爲爻爼爿牀牆牋牘牴牾犂犁犇犒犖犢犧犹犲狃狆狄狎狒狢狠狡狹狷倏猗猊猜猖猝猴猯猩猥猾獎獏默獗獪獨獰獸獵獻獺珈玳珎玻珀珥珮珞璢琅瑯琥珸琲琺瑕琿瑟瑙瑁瑜瑩瑰瑣瑪瑶瑾璋璞璧瓊瓏瓔珱瓠瓣" +
        "瓧瓩瓮瓲瓰瓱瓸瓷甄甃甅甌甎甍甕甓甞甦甬甼畄畍畊畉畛畆畚畩畤畧畫畭畸當疆疇畴疊疉疂疔疚疝疥疣痂疳痃疵疽疸疼疱痍痊痒痙痣痞痾痿痼瘁痰痺痲痳瘋瘍瘉瘟瘧瘠瘡瘢瘤瘴瘰瘻癇癈癆癜癘癡癢癨癩癪癧癬癰癲癶癸發皀皃皈皋皎皖皓皙皚皰皴皸皹皺盂盍盖盒盞盡盥盧盪蘯盻眈眇眄眩眤眞眥" +
        "眦眛眷眸睇睚睨睫睛睥睿睾睹瞎瞋瞑瞠瞞瞰瞶瞹瞿瞼瞽瞻矇矍矗矚矜矣矮矼砌砒礦砠礪硅碎硴碆硼碚碌碣碵碪碯磑磆磋磔碾碼磅磊磬磧磚磽磴礇礒礑礙礬礫祀祠祗祟祚祕祓祺祿禊禝禧齋禪禮禳禹禺秉秕秧秬秡秣稈稍稘稙稠稟禀稱稻稾稷穃穗穉穡穢穩龝穰穹穽窈窗窕窘窖窩竈窰窶竅竄窿邃竇竊" +
        "竍竏竕竓站竚竝竡竢竦竭竰笂笏笊笆笳笘笙笞笵笨笶筐筺笄筍笋筌筅筵筥筴筧筰筱筬筮箝箘箟箍箜箚箋箒箏筝箙篋篁篌篏箴篆篝篩簑簔篦篥籠簀簇簓篳篷簗簍篶簣簧簪簟簷簫簽籌籃籔籏籀籐籘籟籤籖籥籬籵粃粐粤粭粢粫粡粨粳粲粱粮粹粽糀糅糂糘糒糜糢鬻糯糲糴糶糺紆紂紜紕紊絅絋紮紲紿紵" +
        "絆絳絖絎絲絨絮絏絣經綉絛綏絽綛綺綮綣綵緇綽綫總綢綯緜綸綟綰緘緝緤緞緻緲緡縅縊縣縡縒縱縟縉縋縢繆繦縻縵縹繃縷縲縺繧繝繖繞繙繚繹繪繩繼繻纃緕繽辮繿纈纉續纒纐纓纔纖纎纛纜缸缺罅罌罍罎罐网罕罔罘罟罠罨罩罧罸羂羆羃羈羇羌羔羞羝羚羣羯羲羹羮羶羸譱翅翆翊翕翔翡翦翩翳翹飜" +
        "耆耄耋耒耘耙耜耡耨耿耻聊聆聒聘聚聟聢聨聳聲聰聶聹聽聿肄肆肅肛肓肚肭冐肬胛胥胙胝胄胚胖脉胯胱脛脩脣脯腋隋腆脾腓腑胼腱腮腥腦腴膃膈膊膀膂膠膕膤膣腟膓膩膰膵膾膸膽臀臂膺臉臍臑臙臘臈臚臟臠臧臺臻臾舁舂舅與舊舍舐舖舩舫舸舳艀艙艘艝艚艟艤艢艨艪艫舮艱艷艸艾芍芒芫芟芻芬" +
        "苡苣苟苒苴苳苺莓范苻苹苞茆苜茉苙茵茴茖茲茱荀茹荐荅茯茫茗茘莅莚莪莟莢莖茣莎莇莊荼莵荳荵莠莉莨菴萓菫菎菽萃菘萋菁菷萇菠菲萍萢萠莽萸蔆菻葭萪萼蕚蒄葷葫蒭葮蒂葩葆萬葯葹萵蓊葢蒹蒿蒟蓙蓍蒻蓚蓐蓁蓆蓖蒡蔡蓿蓴蔗蔘蔬蔟蔕蔔蓼蕀蕣蕘蕈蕁蘂蕋蕕薀薤薈薑薊薨蕭薔薛藪薇薜蕷蕾" +
        "薐藉薺藏薹藐藕藝藥藜藹蘊蘓蘋藾藺蘆蘢蘚蘰蘿虍乕虔號虧虱蚓蚣蚩蚪蚋蚌蚶蚯蛄蛆蚰蛉蠣蚫蛔蛞蛩蛬蛟蛛蛯蜒蜆蜈蜀蜃蛻蜑蜉蜍蛹蜊蜴蜿蜷蜻蜥蜩蜚蝠蝟蝸蝌蝎蝴蝗蝨蝮蝙蝓蝣蝪蠅螢螟螂螯蟋螽蟀蟐雖螫蟄螳蟇蟆螻蟯蟲蟠蠏蠍蟾蟶蟷蠎蟒蠑蠖蠕蠢蠡蠱蠶蠹蠧蠻衄衂衒衙衞衢衫袁衾袞衵衽袵" +
        "衲袂袗袒袮袙袢袍袤袰袿袱裃裄裔裘裙裝裹褂裼裴裨裲褄褌褊褓襃褞褥褪褫襁襄褻褶褸襌褝襠襞襦襤襭襪襯襴襷襾覃覈覊覓覘覡覩覦覬覯覲覺覽覿觀觚觜觝觧觴觸訃訖訐訌訛訝訥訶詁詛詒詆詈詼詭詬詢誅誂誄誨誡誑誥誦誚誣諄諍諂諚諫諳諧諤諱謔諠諢諷諞諛謌謇謚諡謖謐謗謠謳鞫謦謫謾謨譁" +
        "譌譏譎證譖譛譚譫譟譬譯譴譽讀讌讎讒讓讖讙讚谺豁谿豈豌豎豐豕豢豬豸豺貂貉貅貊貍貎貔豼貘戝貭貪貽貲貳貮貶賈賁賤賣賚賽賺賻贄贅贊贇贏贍贐齎贓賍贔贖赧赭赱赳趁趙跂趾趺跏跚跖跌跛跋跪跫跟跣跼踈踉跿踝踞踐踟蹂踵踰踴蹊蹇蹉蹌蹐蹈蹙蹤蹠踪蹣蹕蹶蹲蹼躁躇躅躄躋躊躓躑躔躙躪躡" +
        "躬躰軆躱躾軅軈軋軛軣軼軻軫軾輊輅輕輒輙輓輜輟輛輌輦輳輻輹轅轂輾轌轉轆轎轗轜轢轣轤辜辟辣辭辯辷迚迥迢迪迯邇迴逅迹迺逑逕逡逍逞逖逋逧逶逵逹迸遏遐遑遒逎遉逾遖遘遞遨遯遶隨遲邂遽邁邀邊邉邏邨邯邱邵郢郤扈郛鄂鄒鄙鄲鄰酊酖酘酣酥酩酳酲醋醉醂醢醫醯醪醵醴醺釀釁釉釋釐釖釟" +
        "釡釛釼釵釶鈞釿鈔鈬鈕鈑鉞鉗鉅鉉鉤鉈銕鈿鉋鉐銜銖銓銛鉚鋏銹銷鋩錏鋺鍄錮錙錢錚錣錺錵錻鍜鍠鍼鍮鍖鎰鎬鎭鎔鎹鏖鏗鏨鏥鏘鏃鏝鏐鏈鏤鐚鐔鐓鐃鐇鐐鐶鐫鐵鐡鐺鑁鑒鑄鑛鑠鑢鑞鑪鈩鑰鑵鑷鑽鑚鑼鑾钁鑿閂閇閊閔閖閘閙閠閨閧閭閼閻閹閾闊濶闃闍闌闕闔闖關闡闥闢阡阨阮阯陂陌陏陋陷陜陞" +
        "陝陟陦陲陬隍隘隕隗險隧隱隲隰隴隶隸隹雎雋雉雍襍雜霍雕雹霄霆霈霓霎霑霏霖霙霤霪霰霹霽霾靄靆靈靂靉靜靠靤靦靨勒靫靱靹鞅靼鞁靺鞆鞋鞏鞐鞜鞨鞦鞣鞳鞴韃韆韈韋韜韭齏韲竟韶韵頏頌頸頤頡頷頽顆顏顋顫顯顰顱顴顳颪颯颱颶飄飃飆飩飫餃餉餒餔餘餡餝餞餤餠餬餮餽餾饂饉饅饐饋饑饒饌" +
        "饕馗馘馥馭馮馼駟駛駝駘駑駭駮駱駲駻駸騁騏騅駢騙騫騷驅驂驀驃騾驕驍驛驗驟驢驥驤驩驫驪骭骰骼髀髏髑髓體髞髟髢髣髦髯髫髮髴髱髷髻鬆鬘鬚鬟鬢鬣鬥鬧鬨鬩鬪鬮鬯鬲魄魃魏魍魎魑魘魴鮓鮃鮑鮖鮗鮟鮠鮨鮴鯀鯊鮹鯆鯏鯑鯒鯣鯢鯤鯔鯡鰺鯲鯱鯰鰕鰔鰉鰓鰌鰆鰈鰒鰊鰄鰮鰛鰥鰤鰡鰰鱇鰲鱆鰾" +
        "鱚鱠鱧鱶鱸鳧鳬鳰鴉鴈鳫鴃鴆鴪鴦鶯鴣鴟鵄鴕鴒鵁鴿鴾鵆鵈鵝鵞鵤鵑鵐鵙鵲鶉鶇鶫鵯鵺鶚鶤鶩鶲鷄鷁鶻鶸鶺鷆鷏鷂鷙鷓鷸鷦鷭鷯鷽鸚鸛鸞鹵鹹鹽麁麈麋麌麒麕麑麝麥麩麸麪麭靡黌黎黏黐黔黜點黝黠黥黨黯黴黶黷黹黻黼黽鼇鼈皷鼕鼡鼬鼾齊齒齔齣齟齠齡齦齧齬齪齷齲齶龕龜龠堯槇遙瑤凜熙纊褜" +
        "鍈銈蓜俉炻昱棈鋹曻彅丨仡仼伀伃伹佖侒侊侚侔俍偀倢俿倞偆偰偂傔僴僘兊兤冝冾凬刕劜劦勀勛匀匇匤卲厓厲叝﨎咜咊咩哿喆坙坥垬埈埇﨏塚增墲夋奓奛奝奣妤妺孖寀甯寘寬尞岦岺峵崧嵓﨑嵂嵭嶸嶹巐弡弴彧德忞恝悅悊惞惕愠惲愑愷愰憘戓抦揵摠撝擎敎昀昕昻昉昮昞昤晥晗晙晴晳暙暠暲暿曺" +
        "朎朗杦枻桒柀栁桄棏﨓楨﨔榘槢樰橫橆橳橾櫢櫤毖氿汜沆汯泚洄涇浯涖涬淏淸淲淼渹湜渧渼溿澈澵濵瀅瀇瀨炅炫焏焄煜煆煇凞燁燾犱犾猤猪獷玽珉珖珣珒琇珵琦琪琩琮瑢璉璟甁畯皂皜皞皛皦益睆劯砡硎硤硺礰礼神祥禔福禛竑竧靖竫箞精絈絜綷綠緖繒罇羡羽茁荢荿菇菶葈蒴蕓蕙蕫﨟薰蘒﨡蠇裵" +
        "訒訷詹誧誾諟諸諶譓譿賰賴贒赶﨣軏﨤逸遧郞都鄕鄧釚釗釞釭釮釤釥鈆鈐鈊鈺鉀鈼鉎鉙鉑鈹鉧銧鉷鉸鋧鋗鋙鋐﨧鋕鋠鋓錥錡鋻﨨錞鋿錝錂鍰鍗鎤鏆鏞鏸鐱鑅鑈閒隆﨩隝隯霳喟啻啾喘喞單啼Я‐ё" +
        "д㍉" +
        "" +
        "" +
        "☒" +
        "ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõö÷øùúûüýþÿ"
    );
}
