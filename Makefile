# For the maintainer. Everything else is in the justfile (just --list).
#   make release BRANCH=name   take a branch, check it, sign it and send it to everyone
#   make release PR=12         the same for a pull request
#   make release               what is staged or already committed here
# MSG="..." sets the commit message; without it an editor opens.
# BRANCH, PR and MSG reach the script through the environment: a branch name is never part of a command line here.
.PHONY: release
release:
	@bash scripts/release.sh
