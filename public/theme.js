// Apply a saved preference before the page styles render.
try {
  const savedTheme = window.localStorage.getItem('ami-theme');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    document.documentElement.dataset.theme = savedTheme;
  }
} catch {
  // The styles default to light when storage is unavailable.
}
