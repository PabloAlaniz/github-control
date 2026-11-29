# Code search

**Search code** (under the repo search box, or from the command palette) looks for text in the default branch of every repo on the dashboard and shows the files and lines that match, grouped by repo. It can be narrowed to one repo or one language, and GitHub's qualifiers work too: `"exact phrase"`, `path:src`, `filename:Dockerfile`, `extension:yml`.

This is the one page that asks GitHub when you use it, because code is not something a sync can cache. It uses GitHub's code search, which allows about 10 searches a minute and returns the first 50 files. Repos you archived, paused or do not track are left out of the results.
