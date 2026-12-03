# Repository instructions

- Start with [the project overview](docs/project-overview.md) to find the relevant entry points, modules, and tests.
- Keep changes focused on the request. Reuse existing code where practical and preserve unrelated working-tree changes.
- Keep model inspection in the browser. Treat model files as untrusted input, read only the bytes needed for inspection, and avoid executing model contents or uploading files.
- Keep the static and runtime homepage content in sync when changing shared copy or links. Keep public routes, navigation, and the sitemap in sync when adding or moving pages.
- Run checks relevant to the change before committing. For application changes, use `npm test` and `npm run build`.
- Create a local commit after each requested change is fully implemented and verified. Stage only the files for that change. If the change needs refinement later, make a follow-up commit and preserve the original commit.
- Leave all pushes to the user. Commit locally and report the commit hashes.
