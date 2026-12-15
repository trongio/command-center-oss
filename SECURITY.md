# Reporting a security problem

Please report it privately, not in a public issue: on this repository's page choose **Security**, then
**Report a vulnerability** (GitHub's private vulnerability reporting).

Say what an attacker needs to have, what they get, and how to reproduce it on a default install or in demo
mode. This is a spare-time project: you can expect an answer, but there is no promised time and no bounty.

Only the newest commit of `main` gets fixes. Installs with automatic updates on receive them at their next
start (see [docs/UPDATES.md](docs/UPDATES.md)).

What the program protects against and what it does not is in [docs/SECURITY.md](docs/SECURITY.md). What you
should know before installing it is in [docs/KNOWN-RISKS.md](docs/KNOWN-RISKS.md). These are known and by
design, so they are not reports on their own: whoever holds the token can run commands as you, and the
connection is plain HTTP.
