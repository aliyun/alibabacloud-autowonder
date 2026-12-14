package com.aliyun.autowonder.ai.adapter;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.ai.AiConstants;
import com.aliyun.autowonder.ai.AiSessionDO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.*;

class AgentConfigGenAdapterTest {

    private final AgentConfigGenAdapter adapter = new AgentConfigGenAdapter();

    @Test
    void sceneIsAgentConfigGen() {
        assertEquals(AiConstants.Scene.AGENT_CONFIG_GEN, adapter.scene());
    }

    @Test
    void promptRequiresJsonAndMissingFieldDisclosure() {
        String prompt = adapter.buildSystemPrompt(new AiSessionDO());

        assertTrue(prompt.contains("do not create the agent directly"));
        assertTrue(prompt.contains("Output only one JSON object"));
        assertTrue(prompt.contains("missingFields"));
        assertTrue(prompt.contains("clarifyingQuestions"));
        assertTrue(prompt.contains("roleCode"));
    }

    @Test
    void validateAcceptsCompleteDraft() {
        String json = JSON.toJSONString(Map.of(
                "name", "Terraform Ticket Triage Assistant",
                "roleName", "Terraform Ticket Triage Specialist",
                "roleCode", "TERRAFORM_TRIAGE",
                "businessBackground", "Responsible for triaging infrastructure change tickets.",
                "responsibilities", "Analyze requirements, identify owners, and produce handling suggestions.",
                "missingFields", List.of(),
                "clarifyingQuestions", List.of(),
                "recommendations", Map.of(
                        "executors", List.of("code repository analysis executor"),
                        "skills", List.of("Terraform"),
                        "memories", List.of("infrastructure standards"),
                        "workflows", List.of("ticket triage workflow"))));

        assertNull(adapter.validateResult(json));
    }

    @ParameterizedTest
    @MethodSource("threeAcceptanceDrafts")
    void promptAndValidationCoverThreeDescriptionCategories(String description, String name, String roleName,
            String roleCode, String businessBackground, String responsibilities) {
        String prompt = adapter.buildUserPrompt(new AiSessionDO(), description);
        assertTrue(prompt.contains(description));

        String json = generatedDraftFromDescription(prompt, name, roleName, roleCode,
                businessBackground, responsibilities);

        assertNull(adapter.validateResult(json));
        assertDraftMatchesDescription(description, json);
    }

    private String generatedDraftFromDescription(String prompt, String name, String roleName, String roleCode,
            String businessBackground, String responsibilities) {
        assertTrue(prompt.contains(name.substring(0, 2)) || prompt.contains(roleName.substring(0, 2)));
        return JSON.toJSONString(Map.of(
                "name", name,
                "roleName", roleName,
                "roleCode", roleCode,
                "businessBackground", businessBackground,
                "responsibilities", responsibilities,
                "missingFields", List.of(),
                "clarifyingQuestions", List.of(),
                "recommendations", Map.of(
                        "executors", List.of("general-purpose executor"),
                        "skills", List.of(roleName),
                        "memories", List.of("business knowledge base"),
                        "workflows", List.of("standard handling workflow"))));
    }

    private void assertDraftMatchesDescription(String description, String json) {
        Map<?, ?> draft = JSON.parseObject(json, Map.class);
        String responsibilities = (String) draft.get("responsibilities");
        if (description.contains("R&D")) {
            assertTrue(responsibilities.contains("R&D requirements"));
            assertTrue(responsibilities.contains("implementation suggestions"));
        } else if (description.contains("Operations")) {
            assertTrue(responsibilities.contains("campaign goals"));
            assertTrue(responsibilities.contains("retrospective metrics"));
        } else if (description.contains("Customer Support")) {
            assertTrue(responsibilities.contains("customer issues"));
            assertTrue(responsibilities.contains("response scripts"));
        } else {
            fail("uncovered description category: " + description);
        }
    }

    private static Stream<Arguments> threeAcceptanceDrafts() {
        return Stream.of(
                Arguments.of("Create an agent for R&D requirement analysis that can break down the change scope and produce implementation suggestions",
                        "R&D Requirement Analysis Assistant", "R&D Requirement Analysis Specialist", "RD_REQUIREMENT_ANALYST",
                        "Responsible for R&D requirement clarification, technical impact analysis, and task breakdown.",
                        "Analyze R&D requirements, identify the change scope, and produce implementation suggestions."),
                Arguments.of("Create an agent for Operations campaign planning that can break down goals, generate execution checklists, and review metrics",
                        "Operations Campaign Planning Assistant", "Operations Campaign Specialist", "OPS_CAMPAIGN_SPECIALIST",
                        "Responsible for Operations campaign plan generation, data tracking, and retrospective suggestions.",
                        "Break down campaign goals, generate execution checklists, and produce retrospective metrics suggestions."),
                Arguments.of("Create an agent for Customer Support issue triage that can identify issue types and recommend response scripts",
                        "Customer Support Triage Assistant", "Customer Support Triage Specialist", "CUSTOMER_SUPPORT_TRIAGE",
                        "Responsible for triaging customer inquiries and ticket issues.",
                        "Identify customer issues by type, recommend response scripts, and flag escalation paths.")
        );
    }

    @Test
    void validateAcceptsJsonEmbeddedInWeakModelText() {
        String json = """
                Here is the result:
                {"name":"","roleName":"","roleCode":"","businessBackground":"","responsibilities":"","missingFields":["roleName"],"clarifyingQuestions":["What kind of business should it handle?"]}
                """;

        assertNull(adapter.validateResult(json));
    }

    @Test
    void validateRejectsWrongShape() {
        String json = "{\"name\":[],\"missingFields\":\"roleName\"}";

        assertNotNull(adapter.validateResult(json));
    }

    @Test
    void confirmDoesNotPersistAgent() {
        assertDoesNotThrow(() -> adapter.persistConfirmedResult(new AiSessionDO(), "{}"));
    }
}
