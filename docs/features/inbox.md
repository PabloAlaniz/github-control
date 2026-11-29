# Inbox

![The inbox on the dependency updates section, grouped by repo, with four pull requests selected](../images/inbox.png)

The **Inbox** lists the open pull requests and issues of all your active repos. Every sync reads them, and **Refresh** reads them again on demand; opening the page costs no GitHub calls.

- **Sections** are ready-made questions: what needs my review, my pull requests, what is assigned to me, what is ready to merge (green checks, no review pending), dependency updates (Dependabot, Renovate), pull requests nobody touched in 30 days, all pull requests, all issues. "Me" is the account the GitHub token belongs to.
- **Filters** by text, repo, label and draft state live in the URL. Name a combination to keep it under *Saved views*.
- **Keyboard**: `j`/`k` to move, `x` to select, `r` to review or answer, `o` or `Enter` to open on GitHub, `/` to search.
- **Merge** the selected pull requests in one go: dependency updates are grouped by repo so a whole repo can be selected at once.

- **Review** opens a pull request in place, with its description and the files it changes, to approve it, request changes or comment. **Answer** does the same for an issue, with a comment. The fine-grained token needs *Pull requests* and *Issues* set to read and write for this.

Each pull request shows whether its checks pass, fail or are still running, and where its review stands. It keeps the 100 most recently updated open items of each repo.
