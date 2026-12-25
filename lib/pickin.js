// The target picker's eye (public/next/pick-in.js), added to an html page the server hands to a sandboxed frame:
// a pane's page and a plugin's view. The app cannot see into the frame, so the page itself says what was
// pointed at. Before the last </body>, else at the end.
const TAG = '<script src="/assets/pick-in.js"></script>';
module.exports = (page) => (/<\/body\s*>/i.test(page) ? page.replace(/<\/body\s*>(?![\s\S]*<\/body\s*>)/i, TAG + '$&') : page + TAG);
