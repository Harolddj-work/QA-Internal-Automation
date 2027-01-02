export const THEME_STORAGE_KEY = "paw-theme";

/**
 * Synchronous pre-hydration script injected via Next.js <Script strategy="beforeInteractive">
 * in RootLayout so the saved theme class and data-theme attribute apply before first paint.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");var v=t==="light"||t==="dark"?t:"dark";var r=document.documentElement;r.classList.remove("dark","light");r.classList.add(v);r.setAttribute("data-theme",v);r.style.colorScheme=v;}catch(e){}})();`;
