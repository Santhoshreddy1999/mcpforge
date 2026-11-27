// Applies the persisted theme before first paint. Kept as an external file so the
// Content-Security-Policy can forbid inline scripts.
(function () {
  try {
    var stored = localStorage.getItem('mcpforge.theme');
    var prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
    var theme = stored === 'light' || stored === 'dark' ? stored : stored === 'system' && prefersLight ? 'light' : 'dark';
    var root = document.documentElement;
    root.classList.remove('dark', 'light');
    root.classList.add(theme);
  } catch (e) {
    /* storage unavailable: keep the dark default */
  }
})();
