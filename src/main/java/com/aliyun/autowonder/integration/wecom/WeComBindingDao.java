package com.aliyun.autowonder.integration.wecom;

import org.springframework.jdbc.core.BeanPropertyRowMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;
import java.util.List;

@Repository
public class WeComBindingDao {
    private final JdbcTemplate jdbc;
    private final BeanPropertyRowMapper<WeComBinding> mapper = new BeanPropertyRowMapper<>(WeComBinding.class);
    public WeComBindingDao(JdbcTemplate jdbc) { this.jdbc = jdbc; }
    public List<WeComBinding> list(Long tenantId) {
        return jdbc.query("SELECT * FROM wecom_robot_binding WHERE tenant_id=? ORDER BY id DESC", mapper, tenantId);
    }
    public WeComBinding find(Long tenantId, Long id, boolean lock) {
        return jdbc.query("SELECT * FROM wecom_robot_binding WHERE tenant_id=? AND id=?" + (lock ? " FOR UPDATE" : ""),
                mapper, tenantId, id).stream().findFirst().orElse(null);
    }
    public WeComBinding findGroup(Long configId, String groupId) {
        return jdbc.query("SELECT * FROM wecom_robot_binding WHERE platform_config_id=? AND group_id=? LIMIT 1",
                mapper, configId, groupId).stream().findFirst().orElse(null);
    }
    public void insert(WeComBinding row) {
        var keys = new GeneratedKeyHolder();
        jdbc.update(connection -> {
            var ps = connection.prepareStatement("INSERT INTO wecom_robot_binding (tenant_id,platform_config_id,group_id,agent_id,status,creator_id,modifier_id) VALUES (?,?,?,?,?,?,?)", new String[]{"id"});
            ps.setLong(1, row.getTenantId()); ps.setLong(2, row.getPlatformConfigId());
            ps.setString(3, row.getGroupId()); ps.setLong(4, row.getAgentId()); ps.setString(5, row.getStatus());
            ps.setLong(6, row.getCreatorId()); ps.setLong(7, row.getModifierId()); return ps;
        }, keys);
        row.setId(keys.getKey().longValue()); row.setVersion(0); row.setRouteVersion(0L);
    }
    public int update(WeComBinding row) {
        return jdbc.update("UPDATE wecom_robot_binding SET group_id=?,agent_id=?,status=?,route_version=?,modifier_id=?,version=version+1 WHERE tenant_id=? AND id=? AND version=?",
                row.getGroupId(), row.getAgentId(), row.getStatus(), row.getRouteVersion(), row.getModifierId(), row.getTenantId(), row.getId(), row.getVersion());
    }
    public void delete(Long tenantId, Long id) {
        jdbc.update("DELETE FROM wecom_robot_binding WHERE tenant_id=? AND id=?", tenantId, id);
    }
    public void health(WeComBinding row, String error) {
        jdbc.update("UPDATE wecom_robot_binding SET last_success_at=CASE WHEN ? IS NULL THEN CURRENT_TIMESTAMP(3) ELSE last_success_at END,last_error=? WHERE tenant_id=? AND id=?", error, error, row.getTenantId(), row.getId());
    }
}
