// What a call says by itself, and a reply as it should be heard. The words are Portuguese for now.
const words = {
  // Goes with the first message of a call to a conversation.
  intro: '(Ligação de voz: a pessoa ouve pelo fone, talvez sem ver a tela. Enquanto as mensagens começarem com 📞, '
    + 'responda em uma a três frases faladas, sem markdown, listas, tabelas, código nem links. O texto vem de transcrição e pode ter erros. '
    + 'Quando a pessoa se despedir ou pedir para desligar, termine a resposta com 📴: a ligação acaba depois que ela ouvir. Nunca use 📴 em outro caso.)',
  talkingTo: (title) => 'Falando com ' + title,
  question: 'Tem uma pergunta esperando você na tela.',
  notSent: 'Não consegui enviar.',
  notSentBlocked: 'Não enviei: tem uma pergunta esperando você na tela.',
  notSentFinished: 'Não enviei: essa conversa já terminou.',
  code: 'código na tela.',
  table: 'tabela na tela.',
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
