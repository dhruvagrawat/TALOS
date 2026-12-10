const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };

export function createLogger(level = 'info', name = 'core') {
  const min = LEVELS[level] ?? 20;
  const out = (lvl) => (...args) => {
    if (LEVELS[lvl] < min) return;
    const ts = new Date().toISOString().slice(11, 23);
    (lvl === 'error' ? console.error : console.log)(`${ts} ${lvl.toUpperCase().padEnd(5)} [${name}]`, ...args);
  };
  return { debug: out('debug'), info: out('info'), warn: out('warn'), error: out('error'), child: (n) => createLogger(level, `${name}:${n}`) };
}
