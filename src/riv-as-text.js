// For a copy of the site hosted where .riv files can't be served (a Claude
// artifact): each .riv is published beside the page as base64 text,
// `name.riv.txt`. Only in a build with VITE_RIV_AS_TEXT=1; anywhere else
// this does nothing and is dropped from the bundle.
//
// Rive downloads its files with fetch(), so this wraps fetch: a request for
// a .riv URL reads the .txt instead and answers with the original bytes.
if (import.meta.env.VITE_RIV_AS_TEXT === "1") {
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
    if (!url || !/\.riv(\?|#|$)/.test(url)) return originalFetch(input, init);
    const textUrl = url.replace(/\.riv(?=\?|#|$)/, ".riv.txt");
    return originalFetch(textUrl, init).then(async (response) => {
      if (!response.ok) return response;
      const base64 = (await response.text()).trim();
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return new Response(bytes, { status: 200, headers: { "Content-Type": "application/octet-stream" } });
    });
  };
}
