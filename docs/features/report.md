# Report

The **Report** page answers "what happened while I was not looking" for the last 7, 14 or 30 days. It opens with a few sentences (CI that is failing, services that went down, alerts opened and resolved, releases, pull requests ready to merge, changes that were reverts or hotfixes) and then gives the detail: stars and lines of code gained per repo, views against the period before, releases published, open alerts, and uptime and incidents per service.

It is built from what the dashboard already stores, so it costs no GitHub calls. Agents get the same through the `get_report` MCP tool.
