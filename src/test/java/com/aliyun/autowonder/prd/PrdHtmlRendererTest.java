package com.aliyun.autowonder.prd;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The renderer is the structural guarantee behind "HTML and structured data come from the same
 * versioned design": whatever the model returns is re-rendered from parsed design data, so the
 * document can only ever contain what the structured data holds.
 */
class PrdHtmlRendererTest {

    @Test
    void rendersEveryRequiredPrdSection() {
        String html = PrdHtmlRenderer.render(sample());

        for (String heading : List.of("Background", "Goals", "User roles", "Scope",
                "Entry points and information architecture", "Core user flows", "Page layout and interaction prototypes", "Data fields and validation",
                "API dependencies", "Requirements and acceptance criteria", "Open questions", "Risks", "Changes")) {
            assertTrue(html.contains("<h2>" + heading + "</h2>"), "missing section: " + heading);
        }
        // Scope is split into two sub-sections under the "Scope" heading.
        assertTrue(html.contains("<h3>In scope</h3>"), "missing in-scope sub-section");
        assertTrue(html.contains("<h3>Non-goals</h3>"), "missing non-goal sub-section");
        for (String state : List.of("Normal", "Loading", "Empty", "Error", "Access denied")) {
            assertTrue(html.contains(">" + state + "</th>"), "missing page state: " + state);
        }
    }

    @Test
    void isDeterministicForTheSameDesignData() {
        String first = PrdHtmlRenderer.render(sample());
        String second = PrdHtmlRenderer.render(sample());

        assertEquals(first, second, "identical input must render identically so digests stay stable");
        assertTrue(first.startsWith("<!DOCTYPE html>"));
        assertFalse(PrdHtmlRenderer.RENDERER_VERSION.isBlank());
    }

    @Test
    void requirementContentMatchesTheStructuredDataExactly() {
        PrdDesignData data = sample();
        String html = PrdHtmlRenderer.render(data);

        for (PrdDesignData.Requirement requirement : data.getRequirements()) {
            assertTrue(html.contains("id=\"req-" + requirement.getKey() + "\""),
                    "requirement anchor missing: " + requirement.getKey());
            assertTrue(html.contains(PrdHtmlRenderer.esc(requirement.getTitle())));
            for (String criterion : requirement.getAcceptanceCriteria()) {
                assertTrue(html.contains(PrdHtmlRenderer.esc(criterion)),
                        "acceptance criterion not rendered: " + criterion);
            }
        }
        // An excluded requirement stays visible but is marked, never silently dropped.
        assertTrue(html.contains("Excluded this round"));
    }

    @Test
    void escapesAuthorAndModelSuppliedText() {
        PrdDesignData data = new PrdDesignData();
        data.setTitle("</title><script>alert(1)</script>");
        data.setBackground("Tom & Jerry <b>bold</b>");
        PrdDesignData.Requirement requirement = new PrdDesignData.Requirement();
        requirement.setKey("REQ-1");
        requirement.setTitle("<img src=x onerror=alert(1)>");
        requirement.setAcceptanceCriteria(List.of("a < b && c > d"));
        data.setRequirements(List.of(requirement));

        String html = PrdHtmlRenderer.render(data);

        assertFalse(html.contains("<script>alert(1)</script>"), "script must not survive escaping");
        assertFalse(html.contains("<img src=x onerror=alert(1)>"));
        assertFalse(html.contains("<b>bold</b>"));
        assertTrue(html.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
        assertTrue(html.contains("Tom &amp; Jerry"));
        assertTrue(html.contains("a &lt; b &amp;&amp; c &gt; d"));
    }

    @Test
    void prototypeIsSandboxedWithoutSameOriginAndExternalNetworkIsBlocked() {
        PrdDesignData data = sample();
        data.getPages().get(0).setMockHtml("<button onclick=\"alert(1)\">Click me</button>");

        String html = PrdHtmlRenderer.render(data);

        assertTrue(html.contains("sandbox=\"allow-scripts\""), "prototype must allow only scripts");
        assertFalse(html.contains("allow-same-origin"), "prototype must not reach the PRD document");
        assertFalse(html.contains("allow-top-navigation"), "prototype must not escape the host page");
        // The prototype markup goes into srcdoc as an escaped attribute, never as live markup.
        assertTrue(html.contains("srcdoc=\"&lt;button onclick=&quot;alert(1)&quot;&gt;"));
        assertFalse(html.contains("<button onclick=\"alert(1)\">"));
        assertTrue(html.contains("default-src 'none'"), "CSP must forbid external resources");
        assertTrue(html.contains("base-uri 'none'"));
        assertTrue(html.contains("form-action 'none'"));
        assertTrue(html.contains("<meta name=\"referrer\" content=\"no-referrer\">"));
    }

    @Test
    void interfaceStatusDistinguishesExistingFromPlanned() {
        PrdDesignData data = new PrdDesignData();
        PrdDesignData.InterfaceDependency existing = new PrdDesignData.InterfaceDependency();
        existing.setName("Query work items");
        existing.setStatus("EXISTING");
        PrdDesignData.InterfaceDependency planned = new PrdDesignData.InterfaceDependency();
        planned.setName("Save PRD version");
        planned.setStatus("PLANNED");
        PrdDesignData.InterfaceDependency unknown = new PrdDesignData.InterfaceDependency();
        unknown.setName("Generate preview");
        unknown.setStatus("TO_BE_CONFIRMED");
        data.setInterfaces(List.of(existing, planned, unknown));

        String html = PrdHtmlRenderer.render(data);

        assertTrue(html.contains(">Existing</span>"));
        assertTrue(html.contains(">Planned</span>"));
        assertTrue(html.contains(">Unconfirmed</span>"));
        // The document states outright that planned interfaces are not existing capabilities.
        assertTrue(html.contains("not existing capabilities"));
    }

    @Test
    void blockingQuestionsAreFlaggedAndResolvedOnesAreNot() {
        PrdDesignData data = new PrdDesignData();
        PrdDesignData.OpenQuestion blocking = new PrdDesignData.OpenQuestion();
        blocking.setKey("Q-1");
        blocking.setQuestion("How is the permission model defined?");
        blocking.setBlocking(true);
        PrdDesignData.OpenQuestion resolved = new PrdDesignData.OpenQuestion();
        resolved.setKey("Q-2");
        resolved.setQuestion("Copy language?");
        resolved.setResolved(true);
        resolved.setResolution("Follow the choice of the user");
        data.setOpenQuestions(List.of(blocking, resolved));

        String html = PrdHtmlRenderer.render(data);

        assertTrue(html.contains(">Blocking</span>"));
        assertTrue(html.contains(">Resolved</span>"));
        assertTrue(html.contains("Follow the choice of the user"));
        assertEquals(List.of(blocking), data.unresolvedBlockingQuestions());
    }

    @Test
    void missingOptionalContentDegradesInsteadOfFailing() {
        String html = PrdHtmlRenderer.render(new PrdDesignData());

        assertTrue(html.startsWith("<!DOCTYPE html>"));
        assertTrue(html.contains("<h2>Requirements and acceptance criteria</h2>"));
        assertTrue(html.contains("No requirements are defined in this version."));
        // Optional sections are simply absent rather than rendered as empty shells.
        assertFalse(html.contains("API dependencies"));
        assertFalse(html.contains("interaction prototypes"));
    }

    @Test
    void englishDocumentLabelsDoNotTranslateUserContent() {
        PrdDesignData data = sample();
        data.setLanguage("en-US");
        data.setTitle("User-authored title");
        String html = PrdHtmlRenderer.render(data);
        assertTrue(html.contains("lang=\"en-US\""));
        assertTrue(html.contains("Requirements and acceptance criteria"));
        assertTrue(html.contains("User-authored title"));
    }

    static PrdDesignData sample() {
        PrdDesignData data = new PrdDesignData();
        data.setTitle("Bulk work item import");
        data.setBackground("Operations needs to bulk-import historical work items.");
        data.setGoals("Support CSV bulk import with per-row validation results.");
        data.setUserRoles(List.of("Operations", "Workspace admin"));
        data.setInScope(List.of("CSV upload", "Per-row validation"));
        data.setNonGoals(List.of("No scheduled import"));
        data.setTargetProjectAdaptation("Reuse the frontend app's antd Upload and ThemedTable.");

        PrdDesignData.FeatureEntry entry = new PrdDesignData.FeatureEntry();
        entry.setLocation("Work item list page action area");
        entry.setCapability("Bulk import");
        data.setFeatureEntries(List.of(entry));

        PrdDesignData.FlowStep step = new PrdDesignData.FlowStep();
        step.setOrder(1);
        step.setActor("Operations");
        step.setAction("Upload the CSV and confirm the import results");
        data.setUserFlows(List.of(step));

        PrdDesignData.PageDesign page = new PrdDesignData.PageDesign();
        page.setPageKey("import");
        page.setName("Bulk import dialog");
        page.setRoute("/workitems?import=1");
        page.setLayout("Centered dialog with an upload area on top and a results table below");
        page.setInteractions(List.of("Show a preview of the first 10 rows after a file is selected"));
        page.setNormalState("Show the import results table");
        page.setLoadingState("Show progress during upload");
        page.setEmptyState("Prompt when no file is selected");
        page.setErrorState("Show the row number and reason when parsing fails");
        page.setForbiddenState("Read-only members do not see the entry point");
        data.setPages(List.of(page));

        PrdDesignData.DataField field = new PrdDesignData.DataField();
        field.setName("title");
        field.setType("string");
        field.setRequired(true);
        field.setValidation("1-200 characters");
        field.setDescription("Work item title");
        data.setDataFields(List.of(field));

        PrdDesignData.InterfaceDependency existing = new PrdDesignData.InterfaceDependency();
        existing.setName("Create work item");
        existing.setMethod("POST");
        existing.setPath("/api/workitems");
        existing.setStatus("EXISTING");
        PrdDesignData.InterfaceDependency planned = new PrdDesignData.InterfaceDependency();
        planned.setName("Bulk import");
        planned.setMethod("POST");
        planned.setPath("/api/workitems/batch-import");
        planned.setStatus("PLANNED");
        data.setInterfaces(List.of(existing, planned));

        PrdDesignData.Requirement first = new PrdDesignData.Requirement();
        first.setKey("REQ-001");
        first.setTitle("Upload CSV");
        first.setDescription("Support UTF-8 encoded CSV files.");
        first.setPriority("P0");
        first.setAcceptanceCriteria(List.of("Reject files over 10MB and explain why"));

        PrdDesignData.Requirement second = new PrdDesignData.Requirement();
        second.setKey("REQ-002");
        second.setTitle("Scheduled import");
        second.setExcluded(true);
        second.setAcceptanceCriteria(List.of("Not implemented in this version"));
        data.setRequirements(List.of(first, second));

        PrdDesignData.OpenQuestion question = new PrdDesignData.OpenQuestion();
        question.setKey("Q-001");
        question.setQuestion("Are duplicate titles allowed?");
        question.setBlocking(true);
        data.setOpenQuestions(List.of(question));

        data.setRisks(List.of("Parsing large files may time out"));
        data.setChangeLog("First version.");
        return data;
    }
}
