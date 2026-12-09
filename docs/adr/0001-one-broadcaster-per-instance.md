# One broadcaster per instance

The old bot could join several Twitch channels and keyed themes, banned gifters and images by broadcaster name. We now run one deployment per Broadcaster, named in the environment, and nothing in the data model carries a broadcaster dimension. This removes a key from every table, query and command; serving a second channel means a second stack with its own database, not a code change.
