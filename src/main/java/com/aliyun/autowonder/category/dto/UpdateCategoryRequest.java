package com.aliyun.autowonder.category.dto;

import com.fasterxml.jackson.databind.JsonNode;
import lombok.Getter;
import lombok.Setter;

@Getter
@Setter
public class UpdateCategoryRequest {
    private String name;
    private Long parentId;
    private String description;
    private boolean namePresent;
    private boolean parentIdPresent;
    private boolean descriptionPresent;

    /**
     * Field presence has distinct semantics: omitted keeps the current value, explicit JSON null clears it
     * (a null parentId moves the category to the top level), so the body is parsed manually instead of relying on data binding.
     */
    public static UpdateCategoryRequest fromJson(JsonNode body) {
        UpdateCategoryRequest req = new UpdateCategoryRequest();
        if (body == null) {
            return req;
        }
        if (body.has("name")) {
            req.setNamePresent(true);
            req.setName(body.get("name").isNull() ? null : body.get("name").asText());
        }
        if (body.has("parentId")) {
            req.setParentIdPresent(true);
            req.setParentId(longOrNull(body.get("parentId")));
        }
        if (body.has("description")) {
            req.setDescriptionPresent(true);
            req.setDescription(body.get("description").isNull() ? null : body.get("description").asText());
        }
        return req;
    }

    private static Long longOrNull(JsonNode node) {
        if (node == null || node.isNull()) return null;
        if (!node.isIntegralNumber() || !node.canConvertToLong() || node.asLong() <= 0) {
            throw com.aliyun.autowonder.common.error.BizException.keyed(
                    com.aliyun.autowonder.common.error.ErrorCode.PARAM_INVALID, "category.parent_id_positive",
                    new Object[0], "parentId must be a positive integer or null");
        }
        return node.asLong();
    }

}
