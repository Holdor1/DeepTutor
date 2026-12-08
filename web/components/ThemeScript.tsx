import { UI_LAYOUT_ATTRIBUTE, UI_LAYOUT_CSS_VARIANT } from "@/lib/ui-layout";

/**
 * ThemeScript - Initializes theme from localStorage before React hydration
 * This prevents the flash of wrong theme on page load.
 *
 * Must be a Server Component: in Next.js / React 19, <script> tags rendered
 * by Client Components are inert on the client. Rendering it from the server
 * inlines the snippet into the SSR HTML so the browser executes it before
 * hydration.
 */
export default function ThemeScript() {
  const themeScript = `
    (function() {
      try {
        const stored = localStorage.getItem('deeptutor-theme');

        document.documentElement.classList.remove('dark', 'theme-glass', 'theme-snow');

        if (stored === 'dark') {
          document.documentElement.classList.add('dark');
        } else if (stored === 'glass') {
          document.documentElement.classList.add('dark', 'theme-glass');
        } else if (stored === 'snow') {
          document.documentElement.classList.add('theme-snow');
        } else if (stored === 'light') {
          // already clean
        } else {
          // Missing, "system", or unrecognized: paint the OS palette for this
          // load only. Do not freeze it into localStorage.
          if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
            document.documentElement.classList.add('dark');
          } else {
            document.documentElement.classList.add('theme-snow');
          }
        }
      } catch (e) {
        /* localStorage may be disabled */
      }
      // UI layout tokens (see lib/ui-layout.ts) must also paint before React.
      document.documentElement.setAttribute('${UI_LAYOUT_ATTRIBUTE}', '${UI_LAYOUT_CSS_VARIANT}');
      // Paint the Windows desktop frame before hydration and keep its marker
      // on the document root across navigations.
      if (/\\bOpenDeepTutor\\/\\S+\\s+\\(Windows(?:;|\\))/i.test(navigator.userAgent)) {
        document.documentElement.dataset.desktopFrame = 'windows';
      }
    })();
  `;

  return (
    <script
      dangerouslySetInnerHTML={{ __html: themeScript }}
      suppressHydrationWarning
    />
  );
}
