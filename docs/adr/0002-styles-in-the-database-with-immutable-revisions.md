# Styles live in the database, and a Style's wording is never edited in place

Styles were a list in the code, which was simple but meant a Style could only appear, change or be retired through a release. The goal is viewers suggesting Styles that go live on approval (issue #24), which a list in the code cannot serve, so Styles moved into the database, filled once from that list. A Style's wording is kept as Revisions: a new wording is a new Revision, the database refuses a change to an existing one, and every Generation keeps the Revision it was made with. That is the one fact that cannot be reconstructed later, and it has to survive wording being changed by hand in the database, which is how it is changed until there is a feature for it.

## Considered options

- Keep the list in the code and mark Styles as retired there. Enough for retiring alone, and easy to move into the database later, but it would have been built twice once suggestions arrived.
- Styles in the database with the wording as a column that is updated. Simpler, but after the first edit nobody can say which Sweatlings were made with the old wording.
