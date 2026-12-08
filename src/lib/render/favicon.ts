/** Docent "Guided Route" favicon SVG (kept in sync with `static/favicon.svg`). */
export const FAVICON_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
	'<rect x="0.5" y="0.5" width="31" height="31" rx="6.5" fill="#0f172a" stroke="#334155" stroke-width="1"/>' +
	'<path d="M9.5 13.5V22.5H17.5" fill="none" stroke="#334155" stroke-width="2" stroke-linejoin="round"/>' +
	'<path d="M14.5 9.5H22.5V18.5" fill="none" stroke="#3b82f6" stroke-width="2.4" stroke-linejoin="round"/>' +
	'<rect x="5" y="5.5" width="9.5" height="8" rx="1.5" fill="#fff"/>' +
	'<path d="M5 7A1.5 1.5 0 0 1 6.5 5.5H8.5V13.5H6.5A1.5 1.5 0 0 1 5 12Z" fill="#0d9488"/>' +
	'<rect x="17.5" y="18.5" width="9.5" height="8" rx="1.5" fill="#fff"/>' +
	'<path d="M17.5 20A1.5 1.5 0 0 1 19 18.5H21V26.5H19A1.5 1.5 0 0 1 17.5 25Z" fill="#2563eb"/>' +
	'<circle cx="22.5" cy="9.5" r="3.6" fill="#2563eb"/>' +
	'<circle cx="22.5" cy="9.5" r="1.5" fill="#fff"/>' +
	'</svg>';

/** Inline data URI for self-contained HTML exports (standalone viewer and static tour slideshows). */
export const FAVICON_DATA_URI = `data:image/svg+xml,${encodeURIComponent(FAVICON_SVG)}`;
