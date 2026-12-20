SCORPIO TOOLS — website starter

Files:
- index.html: landing/home page
- app.html: browser-based tools workspace

How to preview:
1. Extract the ZIP.
2. Open index.html in a modern browser.
3. Keep app.html in the same folder; homepage tool links open it.

Hosting:
Upload both files to the same folder in any static hosting service (for example Cloudflare Pages or GitHub Pages).

Current feature status:
- AI Metadata Remover: browser re-encoding of JPG/PNG/WebP/BMP. This removes many ordinary metadata fields but does not claim to remove AI provenance credentials, invisible watermarks, or platform-side records.
- PDF Maker: images-to-PDF, uses jsPDF CDN; internet needed to load the library.
- Photo Size Reduction: browser canvas compression/resizing.
- Image Fingerprint Inspector: local SHA-256 and average perceptual hash analysis for integrity/comparison.
- PDF Unlock: interface only; a tested local PDF decryption engine is not included yet.

Privacy:
Files selected by the user are processed in the browser for the implemented tools. The PDF Maker loads its library from a CDN. No file upload endpoint is configured.
