// What a call says by itself, and a reply as it should be heard. The words are English, as the app's are.
const words = {
  // Goes with the first message of a call to a conversation. It names no language: the agent answers in the
  // conversation's own.
  intro: '(Voice call: the person hears you through headphones and may not see the screen. While messages start with 📞, '
    + 'answer in one to three spoken sentences, with no markdown, lists, tables, code or links. The text comes from transcription and may have mistakes. '
    + 'When the person says goodbye or asks to hang up, end your answer with 📴: the call ends once they have heard it. Never use 📴 otherwise.)',
  talkingTo: (title) => 'Talking to ' + title,
  question: 'A question is waiting for you on the screen.',
  notSent: 'I could not send that.',
  notSentBlocked: 'Not sent: a question is waiting for you on the screen.',
  notSentFinished: 'Not sent: this conversation has ended.',
  // Ends a message that stopped because the phone lost its connection while the person was talking.
  cut: '[The message was cut here: the phone lost its connection while the person was still talking. They may not know how much of it arrived.]',
  // Shown on the phone when the browser is the one that speaks and no page of it took the reply.
  noPage: 'The browser voice cannot speak while AimerOS is not on the screen. The answer waits until it is.',
  // An app that speaks by itself never said it had finished.
  noEnd: 'The phone did not say that it had spoken the answer.',
  code: 'code on screen.',
  table: 'table on screen.',
};

// Paragraphs survive: the voice is picked per paragraph, and breathes on newlines.
function spoken(markdown) {
  return String(markdown ?? '')
    .replace(/```[\s\S]*?(```|$)/g, `\n${words.code}\n`)
    .replace(/(?:^[ \t]*\|.*\|[ \t]*(?:\n|$))+/gm, `\n${words.table}\n`)
    .replace(/<([a-z][\w-]*)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, '')
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+(.*)$/gm, (_, line) => (/[.!?:;…]\s*$/.test(line) ? line : line.trimEnd() + '.'))
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/https?:\S+/g, ' link ')
    .replace(/(^|[\s("'])([*_]{1,3}|~~)(?=\S)(.+?)\2(?=[\s.,;:!?)"']|$)/gm, '$1$3')
    .replace(/[`*#[\]~]/g, ' ')
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu, ' ')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

module.exports = { spoken, words };
