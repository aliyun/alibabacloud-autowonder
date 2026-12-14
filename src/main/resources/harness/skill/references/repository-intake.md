# Repository information collection

The following only describes repository fields and editable examples; repositories can be added or removed, and names, URLs, branches, descriptions and relations modified. During initialization these fields are merged into the same project feedback checklist in var.md, without sending a separate repository collection message; the whole checklist is sent as one standalone Chief message for one-click copying. Progress tips go in the preceding explanation message. The example repositories must not be created by default.

```text
The repositories in this project are as follows:
server: https://CUSTOMER_REPOSITORY_HOST/CUSTOMER_REPOSITORY_PATH/server.git, default branch CUSTOMER_DEFAULT_BRANCH
front: https://CUSTOMER_REPOSITORY_HOST/CUSTOMER_REPOSITORY_PATH/front.git, default branch CUSTOMER_DEFAULT_BRANCH
interface: https://CUSTOMER_REPOSITORY_HOST/CUSTOMER_REPOSITORY_PATH/interface.git, default branch CUSTOMER_DEFAULT_BRANCH
middleware: https://CUSTOMER_REPOSITORY_HOST/CUSTOMER_REPOSITORY_PATH/middleware.git, default branch CUSTOMER_DEFAULT_BRANCH

The repository descriptions are as follows:
The server repository is this project's backend code, tech stack Java; all backend business code is developed in this repository
The front repository is this project's client code, tech stack Vue; all frontend code is developed in this repository
The interface repository holds all of this project's interface definitions, tech stack Java; all interface definitions are developed in this repository
The middleware repository holds all of this project's database and Redis operations, tech stack Java; all database and Redis code is developed in this repository

The repository relations are as follows:
The front repository depends on the server repository
The server repository depends on the interface repository and the middleware repository
```

Parse into repository name/url/defaultBranch/description and dependency edges, and show a summary for confirmation. Names must satisfy the platform's single-path-segment rule; duplicates, undefined relation endpoints, example URLs and missing branches are clarified first. When no relations are needed, the customer states so explicitly; never invent dependencies.

Create or reuse current-workspace repositories via platform domain capabilities; never create remote Git repositories. Dependency direction is dependent → dependency, relationType=DEPENDS_ON; the examples are front→server, server→interface, server→middleware. Identical relations are never created twice.

Bind the customer-confirmed project repositories to all agents of the template squad: AW_AUTO_CR, AW_AUTO_REQ_CLARIFIER, AW_AUTO_PM get READ; AW_AUTO_FS_DEV, AW_AUTO_QA get WRITE. Future roles are decided by responsibility: modifying/committing code or merging needs WRITE; analysis/clarification/management/review gets READ; when unclear, ask first, never default to WRITE, and never grant ADMIN. The permission matrix enters the confirmation snapshot; never assign by display name, and never remove other repository bindings. Existing bindings with different permissions must be explicitly shown in the diff and updated after confirmation; repeated binding must not be assumed to have changed permissions.

Repository registration and platform binding do not mean remote Git credentials are ready. Guide the customer to configure authorized access in the execution environment, with secrets as controlled references only; the readiness check requires actual read-only access evidence, and no unrelated commits are created to verify write permissions.
