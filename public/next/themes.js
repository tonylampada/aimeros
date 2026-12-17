// Colour-only themes. The window takes the current space's theme (its own, or the global one), and every
// space row in the sidebar is drawn in its own, so colour says where you are. Every entry has the same keys;
// `light` is the one flag only light themes carry.
// `ansi` is the terminal's 16 colours in xterm's order: black, red, green, yellow, blue, magenta, cyan, white,
// then the bright eight. Each comes from the theme's own published terminal palette. Solarized Dark is the one
// departure: its bright black is the page background there, so it takes base01 as VS Code does.
export const THEMES = {
  aimeros: { name: 'AimerOS', bg: '#111216', bg2: '#0c0d10', s1: '#1a1b21', s2: '#23252d', s3: '#2c2f39', fg: '#ececf1', fg2: '#a6a9b6', fg3: '#6e717d', acc: '#8b9bff', ink: '#0d0f1a', ok: '#4ade80', warn: '#fbbf24', bad: '#f87171',
    ansi: ['#1a1b21', '#f87171', '#4ade80', '#fbbf24', '#7aa2ff', '#c49bff', '#5fd4e0', '#d6d8e0', '#5c606d', '#ff8f8f', '#77eea0', '#ffd666', '#9db8ff', '#d7b8ff', '#8be6ee', '#ffffff'] },
  dracula: { name: 'Dracula', bg: '#282a36', bg2: '#21222c', s1: '#303241', s2: '#3a3c4e', s3: '#44475a', fg: '#f8f8f2', fg2: '#c3c6d6', fg3: '#7f8bb5', acc: '#bd93f9', ink: '#1b1c25', ok: '#50fa7b', warn: '#ffb86c', bad: '#ff5555',
    ansi: ['#21222c', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2', '#6272a4', '#ff6e6e', '#69ff94', '#ffffa5', '#d6acff', '#ff92df', '#a4ffff', '#ffffff'] },
  nord: { name: 'Nord', bg: '#2e3440', bg2: '#272c36', s1: '#353c4a', s2: '#3b4252', s3: '#4c566a', fg: '#eceff4', fg2: '#c5cddb', fg3: '#8591a8', acc: '#88c0d0', ink: '#1f242d', ok: '#a3be8c', warn: '#ebcb8b', bad: '#bf616a',
    ansi: ['#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0', '#4c566a', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#8fbcbb', '#eceff4'] },
  'tokyo-night': { name: 'Tokyo Night', bg: '#1a1b26', bg2: '#16161e', s1: '#1f2335', s2: '#24283b', s3: '#343a55', fg: '#c0caf5', fg2: '#a9b1d6', fg3: '#636da6', acc: '#7aa2f7', ink: '#15161e', ok: '#9ece6a', warn: '#e0af68', bad: '#f7768e',
    ansi: ['#15161e', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#a9b1d6', '#414868', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#c0caf5'] },
  'catppuccin-mocha': { name: 'Catppuccin Mocha', bg: '#1e1e2e', bg2: '#181825', s1: '#26273a', s2: '#313244', s3: '#45475a', fg: '#cdd6f4', fg2: '#a6adc8', fg3: '#7f849c', acc: '#f5c2e7', ink: '#1e1e2e', ok: '#a6e3a1', warn: '#f9e2af', bad: '#f38ba8',
    ansi: ['#45475a', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#bac2de', '#585b70', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#a6adc8'] },
  'catppuccin-latte': { name: 'Catppuccin Latte', light: 1, bg: '#eff1f5', bg2: '#e6e9ef', s1: '#dce0e8', s2: '#ccd0da', s3: '#bcc0cc', fg: '#4c4f69', fg2: '#5c5f77', fg3: '#8c8fa1', acc: '#8839ef', ink: '#ffffff', ok: '#40a02b', warn: '#df8e1d', bad: '#d20f39',
    ansi: ['#5c5f77', '#d20f39', '#40a02b', '#df8e1d', '#1e66f5', '#ea76cb', '#179299', '#acb0be', '#6c6f85', '#d20f39', '#40a02b', '#df8e1d', '#1e66f5', '#ea76cb', '#179299', '#bcc0cc'] },
  'rose-pine': { name: 'Rosé Pine', bg: '#191724', bg2: '#14121d', s1: '#1f1d2e', s2: '#26233a', s3: '#403d52', fg: '#e0def4', fg2: '#908caa', fg3: '#6e6a86', acc: '#ebbcba', ink: '#191724', ok: '#9ccfd8', warn: '#f6c177', bad: '#eb6f92',
    ansi: ['#26233a', '#eb6f92', '#31748f', '#f6c177', '#9ccfd8', '#c4a7e7', '#ebbcba', '#e0def4', '#6e6a86', '#eb6f92', '#31748f', '#f6c177', '#9ccfd8', '#c4a7e7', '#ebbcba', '#e0def4'] },
  'gruvbox-dark': { name: 'Gruvbox Dark', bg: '#282828', bg2: '#1d2021', s1: '#32302f', s2: '#3c3836', s3: '#504945', fg: '#ebdbb2', fg2: '#d5c4a1', fg3: '#928374', acc: '#fe8019', ink: '#1d2021', ok: '#b8bb26', warn: '#fabd2f', bad: '#fb4934',
    ansi: ['#282828', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#a89984', '#928374', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2'] },
  'everforest-dark': { name: 'Everforest Dark', bg: '#2d353b', bg2: '#232a2e', s1: '#343f44', s2: '#3d484d', s3: '#475258', fg: '#d3c6aa', fg2: '#9da9a0', fg3: '#7a8478', acc: '#a7c080', ink: '#232a2e', ok: '#83c092', warn: '#dbbc7f', bad: '#e67e80',
    ansi: ['#475258', '#e67e80', '#a7c080', '#dbbc7f', '#7fbbb3', '#d699b6', '#83c092', '#d3c6aa', '#859289', '#e67e80', '#a7c080', '#dbbc7f', '#7fbbb3', '#d699b6', '#83c092', '#d3c6aa'] },
  'one-dark': { name: 'One Dark', bg: '#282c34', bg2: '#21252b', s1: '#2c313a', s2: '#353b45', s3: '#3e4451', fg: '#dcdfe4', fg2: '#abb2bf', fg3: '#737a88', acc: '#61afef', ink: '#1b1f25', ok: '#98c379', warn: '#e5c07b', bad: '#e06c75',
    ansi: ['#282c34', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#abb2bf', '#5c6370', '#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2', '#ffffff'] },
  monokai: { name: 'Monokai', bg: '#272822', bg2: '#1e1f1c', s1: '#2f302a', s2: '#3e3d32', s3: '#49483e', fg: '#f8f8f2', fg2: '#cfcfc2', fg3: '#8f8b76', acc: '#66d9ef', ink: '#1e1f1c', ok: '#a6e22e', warn: '#e6db74', bad: '#f92672',
    ansi: ['#272822', '#f92672', '#a6e22e', '#f4bf75', '#66d9ef', '#ae81ff', '#a1efe4', '#f8f8f2', '#75715e', '#f92672', '#a6e22e', '#f4bf75', '#66d9ef', '#ae81ff', '#a1efe4', '#f9f8f5'] },
  'ayu-dark': { name: 'Ayu Dark', bg: '#0d1017', bg2: '#0b0e14', s1: '#131721', s2: '#1b212b', s3: '#262d3a', fg: '#bfbdb6', fg2: '#8a9199', fg3: '#6c7380', acc: '#e6b450', ink: '#0b0e14', ok: '#aad94c', warn: '#ff8f40', bad: '#f07178',
    ansi: ['#1e232b', '#ea6c73', '#7fd962', '#f9af4f', '#53bdfa', '#cda1fa', '#90e1c6', '#c7c7c7', '#686868', '#f07178', '#aad94c', '#ffb454', '#59c2ff', '#d2a6ff', '#95e6cb', '#ffffff'] },
  'github-dark': { name: 'GitHub Dark', bg: '#0d1117', bg2: '#010409', s1: '#161b22', s2: '#21262d', s3: '#30363d', fg: '#e6edf3', fg2: '#8b949e', fg3: '#6e7681', acc: '#58a6ff', ink: '#0d1117', ok: '#3fb950', warn: '#d29922', bad: '#f85149',
    ansi: ['#484f58', '#ff7b72', '#3fb950', '#d29922', '#58a6ff', '#bc8cff', '#39c5cf', '#b1bac4', '#6e7681', '#ffa198', '#56d364', '#e3b341', '#79c0ff', '#d2a8ff', '#56d4dd', '#ffffff'] },
  'solarized-dark': { name: 'Solarized Dark', bg: '#002b36', bg2: '#00212b', s1: '#073642', s2: '#0b4554', s3: '#1b5868', fg: '#eee8d5', fg2: '#93a1a1', fg3: '#657b83', acc: '#2aa198', ink: '#002b36', ok: '#859900', warn: '#b58900', bad: '#dc322f',
    ansi: ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5', '#586e75', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3'] },
  'solarized-light': { name: 'Solarized Light', light: 1, bg: '#fdf6e3', bg2: '#f4edd9', s1: '#eee8d5', s2: '#e6dfca', s3: '#d6ceb7', fg: '#073642', fg2: '#586e75', fg3: '#8a9a9c', acc: '#268bd2', ink: '#ffffff', ok: '#859900', warn: '#b58900', bad: '#dc322f',
    ansi: ['#073642', '#dc322f', '#859900', '#b58900', '#268bd2', '#d33682', '#2aa198', '#eee8d5', '#002b36', '#cb4b16', '#586e75', '#657b83', '#839496', '#6c71c4', '#93a1a1', '#fdf6e3'] },
  'github-light': { name: 'GitHub Light', light: 1, bg: '#ffffff', bg2: '#f6f8fa', s1: '#f3f5f7', s2: '#eaeef2', s3: '#d0d7de', fg: '#1f2328', fg2: '#59636e', fg3: '#8c959f', acc: '#0969da', ink: '#ffffff', ok: '#1a7f37', warn: '#9a6700', bad: '#d1242f',
    ansi: ['#24292f', '#cf222e', '#116329', '#4d2d00', '#0969da', '#8250df', '#1b7c83', '#6e7781', '#57606a', '#a40e26', '#1a7f37', '#633c01', '#218bff', '#a475f9', '#3192aa', '#8c959f'] },
};

const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };

// Every colour token the stylesheets read, as one inline style: on :root it themes the window, on a row that row.
// A key the table does not have falls back to the default theme, so a stale stored key never leaves the page bare.
export const themeVars = (k) => { const t = THEMES[k] || THEMES.aimeros, l = t.light; return `--bg:${t.bg};--bg-2:${t.bg2};--surface:${t.s1};--surface-2:${t.s2};--surface-3:${t.s3};--fg:${t.fg};--fg-2:${t.fg2};--fg-3:${t.fg3};--hi:${l ? '#000' : '#fff'};--acc:${t.acc};--acc-ink:${t.ink};--acc-soft:${rgba(t.acc, 0.14)};--acc-line:${rgba(t.acc, 0.45)};--ok:${t.ok};--warn:${t.warn};--bad:${t.bad};--brand:${l ? '#996114' : '#f3bf60'};--line:${l ? 'rgba(0,0,0,.09)' : 'rgba(255,255,255,.07)'};--line-2:${l ? 'rgba(0,0,0,.17)' : 'rgba(255,255,255,.12)'};color-scheme:${l ? 'light' : 'dark'}`; };

// A table entry (or the `theme` event's payload) as an xterm.js theme: the terminal sits on the left half's
// own background, with the theme's 16 colours.
const ANSI = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
export const termTheme = (t) => ({
  background: t.bg, foreground: t.fg, cursor: t.acc, cursorAccent: t.bg, selectionBackground: rgba(t.acc, 0.35),
  ...Object.fromEntries(t.ansi.map((c, i) => [i < 8 ? ANSI[i] : 'bright' + ANSI[i - 8][0].toUpperCase() + ANSI[i - 8].slice(1), c])),
});
