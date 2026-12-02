// ==UserScript==
// @name         Kiraboshi Demo
// @version      0.2
// @description  Steam
// * Unity
// * Naninovel
// ==/UserScript==

const Mono = require('./libMono.js');

let previousText = '';

function cleanText(text) {
    if (!text) return '';

    return text
        // Invisible / zero-width chars.
        .replace(/[\u200B-\u200D\uFEFF]/g, '')
        // Hidden TMP text.
        .replace(/<size=0>.*?<\/size>/gs, '')
        // Other TMP / Naninovel rich-text tags.
        .replace(/<.*?>/gs, '')
        .trim();
}

function getNewPart(current) {
    if (!current)
        return '';

    // First call: send everything visible.
    if (!previousText) {
        previousText = current;
        return current;
    }

    // Normal Kiraboshi behaviour:
    // Naninovel keeps the old dialogue and appends the next line.
    if (current.startsWith(previousText)) {
        const delta = current.slice(previousText.length).trim();
        previousText = current;
        return delta;
    }

    // Text box was cleared/replaced: treat it as a new block.
    previousText = current;
    return current;
}

Mono.setHook(
    'Elringus.Naninovel.Runtime',
    'Naninovel.UI.RevealableText',
    'SetTextValue',
    1,
    {
        onEnter(args) {
            try {
                const raw = args[1].readMonoString();
                const current = cleanText(raw);
                const text = getNewPart(current);

                if (text)
                    trans.send(text);
            }
            catch (e) {
                console.error('[Kiraboshi] SetTextValue: ' + e);
            }
        }
    }
);

console.log('[Kiraboshi] hooked RevealableText.SetTextValue() with append-diff');
