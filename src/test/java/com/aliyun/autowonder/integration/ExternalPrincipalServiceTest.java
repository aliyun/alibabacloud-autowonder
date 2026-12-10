package com.aliyun.autowonder.integration;

import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.integration.common.ExternalPrincipalDO;
import com.aliyun.autowonder.integration.common.ExternalPrincipalDao;
import com.aliyun.autowonder.integration.common.PrincipalRelationSnapshot;
import com.aliyun.autowonder.integration.provider.ExternalPrincipalRef;
import com.aliyun.autowonder.integration.provider.ExternalPrincipalRelation;
import com.aliyun.autowonder.integration.provider.ExternalWorkitemDetail;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class ExternalPrincipalServiceTest {

    @Test
    void resolvesStablePrincipalsAndGenericRelationSnapshot() {
        ExternalPrincipalDao principalDao = mock(ExternalPrincipalDao.class);
        when(principalDao.findBySource("AONE", "reporter"))
                .thenReturn(principal(10001L, "reporter", "Requirement reporter"));
        when(principalDao.findBySource("AONE", "owner"))
                .thenReturn(principal(10002L, "owner", "Business owner"));
        when(principalDao.findBySource("AONE", "collaborator"))
                .thenReturn(principal(10003L, "collaborator", "Collaborator"));
        when(principalDao.upsert(any())).thenReturn(1);

        ExternalWorkitemDetail detail = new ExternalWorkitemDetail();
        detail.setReporter(ExternalPrincipalRef.user("reporter", "Requirement reporter"));
        detail.setBusinessOwner(ExternalPrincipalRef.user("owner", "Business owner"));
        ExternalPrincipalRelation relation = new ExternalPrincipalRelation();
        relation.setSourceKey("collaborators");
        relation.setDisplayName("Collaborator");
        relation.setPrincipals(List.of(
                ExternalPrincipalRef.user("collaborator", "Collaborator"),
                ExternalPrincipalRef.user("collaborator", "Duplicate collaborator")));
        detail.setPrincipalRelations(List.of(relation));

        ExternalPrincipalService.IdentitySnapshot result = new ExternalPrincipalService(principalDao)
                .resolveWorkitem("AONE", detail);

        assertEquals(10001L, result.reporterPrincipalId());
        assertEquals(10002L, result.businessOwnerPrincipalId());
        List<PrincipalRelationSnapshot> snapshots = JSON.parseArray(
                result.principalRelationsJson(), PrincipalRelationSnapshot.class);
        assertEquals(1, snapshots.size());
        assertEquals("collaborators", snapshots.get(0).getSourceKey());
        assertEquals("Collaborator", snapshots.get(0).getDisplayName());
        assertEquals(List.of(10003L), snapshots.get(0).getPrincipalIds());
    }

    private ExternalPrincipalDO principal(long id, String subjectId, String displayName) {
        ExternalPrincipalDO principal = new ExternalPrincipalDO();
        principal.setId(id);
        principal.setSubjectId(subjectId);
        principal.setDisplayName(displayName);
        return principal;
    }
}
