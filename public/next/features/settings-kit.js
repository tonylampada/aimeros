// Shared pieces of the Settings screen's sections: a group of rows, each a label on the left and its control on
// the right, and the line under a label that says whether a space inherits a setting or overrides it.
// Styles: css/settings.css, under #settings.

// label and sub are HTML: escape what came from the user.
export const row = (label, control, { sub = '', cls = '' } = {}) =>
  `<div class="srow${cls ? ' ' + cls : ''}"><div class="sl"><span class="sn">${label}</span>${sub}</div><div class="sc">${control}</div></div>`;

export const group = (rows, { title = '', extra = '' } = {}) =>
  `${title ? `<h4 class="sgh">${title}${extra}</h4>` : ''}<div class="sgroup">${rows}</div>`;

// In space scope: "Inherits All spaces", or "This space · Use global" with a reset that carries data-unset=key.
export const source = (space, over, key) => !space ? ''
  : over ? `<small class="src ovr"><b>This space</b> · <button type="button" class="lnk" data-unset="${key}">Use global</button></small>`
  : '<small class="src">Inherits All spaces</small>';

export const note = (text) => `<small>${text}</small>`;
