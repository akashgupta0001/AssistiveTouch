# Doc Reader

Offline document reader for Android 8 and later. No internet permission: files never leave the phone.

Opens PDF, Word (docx, doc), Excel (xlsx, xls, xlsb), PowerPoint (pptx, ppt), OpenDocument, RTF, EPUB, CSV, text, code, HTML, Markdown, images, email (eml, msg) and ZIP.
Old .doc and .ppt files show text only.

- `app/` Android shell (Java, no libraries)
- `web/` viewers, bundled into the APK by `node build.mjs`
- `ci/` emulator test run on every push

Each push to `doc-reader` builds the APK and publishes it under Releases.
