# Customer project variables

Variables are governed by each template's variables array, no longer limited to the old three CUSTOMER variables. The master keeps the placeholders; customer instances replace them in isolated copies, and secrets use controlled references only.

| Configuration item and complete placeholder | Required when |
|---|---|
| Test configuration: `{{Please fill in the build and unit/component test commands, working directories, scope, coverage tool and thresholds; state explicitly if there is no coverage requirement}}` | All projects; coverage follows the fixed config of the template Skills and is never collected from or modified by the customer |
| Database script conventions: `{{Please fill in the database change script directory and naming, full-schema maintenance requirements, execution entry point and parameter sources, backup, post-execution checks and recovery conventions; state explicitly if database changes are not supported}}` | When database changes are needed; state explicitly if database changes are not supported |
| MR/PR configuration: `{{Please fill in whether MRs or PRs are required, how to create and query them, required checks and approvals, and the merge method; state explicitly if not required, and use controlled references only for credentials}}` | Fixed to no MR/PR creation; internal squad code review is retained |
| Database configuration: `{{Please fill in how database configuration is read, the environment variable names or configuration file path, and the configuration item names for the database type, version, host, port, database name, username and password}}` | When a database connection is needed; mark not applicable when there are no database changes and no unresolved state |
| Deployment merge targets: `{{Please fill in whether merging is needed, the per-repository target branches and the merge entry point; if the deployment Skill handles merging, note the reused entry point, and state explicitly if no merge is needed}}` | Collect the per-repository test environment deployment target branches. Merge the reviewed development branch of this work item into that branch and normal-push, verify the remote commits, then deploy |
| Deployment configuration: `{{Please fill in the deployment scope, authorized environments, directories, how merge and build are started, how artifacts are reused, service and health URLs, version and success criteria; when using CI, fill in the trigger and query commands, run/job identifiers, polling interval and maximum wait}}` | All projects; state the scope and the conditions under which no deployment is needed |
| Read-only smoke configuration: `{{Please fill in the read-only smoke entry point or command, expected results, authentication method and credential references; not applicable when no deployment is needed, and never fill in raw credentials}}` | Fixed to not applicable; smoke information is never collected from the customer; deployment still verifies version and health status per the conventions |

## One-pass collection and instantiation before initialization

First read the template variables declaration and placeholder positions, and build a token → meaning → required information → fill-in status checklist. After the client selection card is submitted, output according to the "Customer fill-in template" below: fill-in instructions go outside the code block, and the five-part customer fill-in content with all examples must be kept complete inside one standalone text fenced code block, so the customer can copy it with the code block's copy button. Do not remove the code fence and show plain Markdown instead, do not split into multiple code blocks, and do not replace template copying with whole-message copying. Keep the five-part structure, all fill-in examples and example markers; do not rewrite it into a form of field names with blank values. Pre-fill known items with customer-confirmed actual information and mark them as provided; unknown items keep concrete examples for replacement. Progress explanations, fill-in tips and follow-up steps must stay outside the code block. Do not put the internal variable mapping table or Chief internal processing rules into the code block, and do not expand deployment into complex tables or multi-round questionnaires. Examples are not default configuration and do not mean the customer has provided information; without explicit customer feedback they must not be used for preview or initialization.

### Customer fill-in template

Copy the template below and replace the examples with your actual project information. Multiple repositories are supported; write "Not applicable" for content that does not apply and "Pending confirmation" for anything unclear. **Do not fill in sensitive values such as passwords or tokens in chat.**

```text
#### 1. Code repositories

Fill in each repository's English name, URL, default branch, description and repository relations.

**Examples:**

- `console`: `git@CUSTOMER_REPOSITORY_HOST:CUSTOMER_REPOSITORY_PATH/console.git`; default branch `CUSTOMER_DEFAULT_BRANCH`; system frontend, React.
- `server`: `git@CUSTOMER_REPOSITORY_HOST:CUSTOMER_REPOSITORY_PATH/server.git`; default branch `CUSTOMER_DEFAULT_BRANCH`; system backend, Java.
- Repository relations: `console` is the frontend of `server` and calls the backend via APIs.

#### 2. Build and test

Fill in the working directory, build command and unit/component test commands per repository. The commands below are examples only; fill in the commands actually executable in your project.

**Examples:**

- `console`: run at the repository root; build `npm ci && npm run build`; test `npm run test -- --run`.
- `server`: run at the repository root; build `./mvnw -B -DskipTests package`; test `./mvnw -B test`.

If there is no test command, write "Not configured yet". Coverage follows the template's fixed configuration and needs no fill-in.

#### 3. Database scripts

When database script changes are involved, describe the script location, schema maintenance approach, execution method and backup/recovery conventions.

**Example:**

> Scripts live in `sql/migrations/` of the `server` repository, named `Vdate_sequence__description.sql`; the latest complete table schema is maintained in `sql/schema.sql`. The deployment script runs migrations centrally, backs up before execution, and verifies migration versions and results afterwards; on failure, deployment stops and the backup is restored after confirmation.

When only connecting to the database without executing script changes, fill in "Database connection only; this section is not applicable"; when no database is used, fill in "Not applicable" for both this section and the next.

#### 4. Database configuration

Fill in the database type, version and how connection configuration is read; **provide configuration item names only, never actual connection values**.

**Environment variable example:**

> `server` uses MySQL 8.0 and reads connection configuration from the environment variables `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USERNAME`, `DB_PASSWORD`.

**Configuration file example:**

> `server` uses MySQL 8.0 and reads `spring.datasource.url`, `spring.datasource.username`, `spring.datasource.password` from `config/application-test.yml`.

**Recommend configuring environment variables and sensitive values centrally on the AutoWonder platform, with no manual per-executor environment setup.**

#### 5. Deployment

Describe **each repository's deployment target branch**, plus the deployment script or Skill and parameters.

Before deployment, merge the development branch of this work item that passed review and tests into the corresponding deployment branch and push, **deploying the merged deployment branch version**. Deployment branches may differ per repository and need not match the repository default branches.

**Engineering script example:**

> Merge the development branch of this work item's `console` repository into `CUSTOMER_CONSOLE_DEPLOY_BRANCH` and the `server` repository's development branch into `CUSTOMER_SERVER_DEPLOY_BRANCH`, pushing each to the remote. During deployment, each repository checks out and syncs its deployment branch, then runs the customer-provided `CUSTOMER_DEPLOY_SCRIPT` at the project root to complete the authorized test environment deployment.

**Deployment Skill example:**

> Merge the development branch of this work item's `console` repository into `CUSTOMER_CONSOLE_DEPLOY_BRANCH` and the `server` repository's development branch into `CUSTOMER_SERVER_DEPLOY_BRANCH`, pushing each to the remote. Then invoke the `CUSTOMER_DEPLOY_SKILL` Skill, with example parameters `ProjectID: CUSTOMER_PROJECT_ID`, `JobID: CUSTOMER_JOB_ID`. The customer must confirm the actual Skill's parameter contract and job configuration, deploying the `CUSTOMER_CONSOLE_DEPLOY_BRANCH` branch of `console` and the `CUSTOMER_SERVER_DEPLOY_BRANCH` branch of `server` respectively.

When using a CI/CD platform, first wrap its API as a Skill, upload it to AutoWonder and complete the required review and publication; an already published Skill can be reused directly. Workspace initialization completes the binding to the deployment agent and the required publications in one pass, with no separate binding needed. **Skill names, parameters and job branch configuration are all governed by the actual configuration.**

```

### Chief internal processing rules (not included in the customer fill-in template)

Never request raw passwords. Unknown variables go to the flow maintainer; do not add ad-hoc customer questions. You must not ask about project shape, MR/PR, coverage, or standalone smoke information. MR/PR is fixed to no MR/PR creation with internal code review retained; coverage follows the template Skill config; read-only smoke is fixed to not applicable. The repository count is judged after actual binding.

1. After receiving feedback, verify the required information; not-applicable requires conditions and justification; unanswered or missing configuration must not be treated as not applicable. Reuse known information directly and only fill in necessary gaps of the same checklist.
2. Map every complete token in the declaration to its final configuration string, forming `variableValues`; assemble repositories, dependencies, per-role repository permissions and published deployment Skill bindings into `configurationChanges` at the same time. Submit both together to `autowonder.preview_workspace_initialization`. Values must not contain unresolved placeholders; fixed values and not-applicable items must not be omitted; fill-in examples must not be treated as confirmed configuration.
3. The unified preview freezes all values, the template version, default executors and repository/permission/deployment bindings. Missing values, unknown variables or conflicts block initialization. Once information is complete and the preview has no conflicts, first show the concise plan and the post-tool-execution follow-up guidance, then execute `autowonder.initialize_workspace` directly, without additional confirmation questions, JSON plans or separate configuration application.
4. The server completes replacement before creating instances, so the first-created SDLC already contains the final configuration. The master and variables declaration are preserved; the registered declaration itself does not count as residue. After initialization, never run another round of the same variable collection or replacement.
5. Save applied values and the instance steps where variables live; later customer-initiated revisions apply by exact diff, without re-applying the master and overwriting other modifications. Failure recovery uses the original frozen values, without switching templates or information.
6. Query the original unified batch via `autowonder.get_workspace_initialization`; only `status=SUCCEEDED` means the template, variables, default executors, repository/permission/deployment bindings and required publications are all complete, at which point the stage is `RUNTIME_PENDING`, which must not be equated with executors online or READY. Follow the SKILL.md follow-up flow to read and provide the real launch commands of all default executors and the unified local management prompt; after the customer launches them, continue with the readiness check. On failure or unknown results, query the original batch first and use `autowonder.resume_workspace_initialization` to fill in only unfinished items, without re-initializing. The old segmented tools are only for recovering existing historical batches, never for new initialization.

## Deployment Skill integration

Collect only one deployment paragraph from the customer: per-repository deployment branches, engineering script or Skill name and required parameters. Read the actual engineering script or uploaded Skill to verify entry points, parameters, build division of labor, query and timeout strategies, and success criteria; do not ask the customer to re-fill details already clear in the implementation. Never invent configuration that was not provided; when genuinely blocked, only fill in necessary gaps of the same deployment paragraph. The engineering-script approach does not force a wrapper Skill; the CI/CD API approach requires an uploaded Skill that has completed the required review and publication first, preferring reuse of existing Skills. Binding to the Test and deployment engineer and the publications required for the binding are completed by the unified initialization batch. Skill-internal variables and template variables are handled uniformly, keeping scopes to avoid same-name confusion.

Freeze the concrete invocations and configuration into the unified preview; the unified initialization batch writes them into this instance's corresponding deployment SDLC steps, invoking explicitly via the real entry points described by the Skill, completing the QA binding and required publications, without splitting into separate post-initialization operations. Customer-shared Skills need instance parameterization or a dedicated copy; never rewrite shared packages in place and affect other squads. When the Skill handles merging/building, deduplicate responsibilities with the original flow, keeping existing gates and the no-deployment branch. When uploads are missing or parameters incomplete, show pending items; never write fictitious Skill references.
