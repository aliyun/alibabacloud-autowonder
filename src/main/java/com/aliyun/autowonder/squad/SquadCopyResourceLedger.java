package com.aliyun.autowonder.squad;

import java.util.ArrayList;
import java.util.List;

/**
 * Ledger of resources created outside the transaction during a single-target copy: nothing to do on commit;
 * on rollback the orchestration layer compensates according to the ledger (best-effort object-storage deletion;
 * locally encrypted ciphertext rolls back with the database transaction, so no remote credential resources need deletion).
 * The ledger stores only reference labels and ossRef, never any plaintext credentials.
 */
public class SquadCopyResourceLedger {

    public static final String KIND_PACKAGE = "PACKAGE";
    public static final String KIND_SECRET_REF = "SECRET_REF";

    private final List<Entry> entries = new ArrayList<>();

    public void recordPackage(String label, String ossRef) {
        entries.add(new Entry(KIND_PACKAGE, label, ossRef));
    }

    public void recordSecretRef(String label) {
        entries.add(new Entry(KIND_SECRET_REF, label, null));
    }

    public List<Entry> entries() {
        return List.copyOf(entries);
    }

    public record Entry(String kind, String label, String ossRef) {
    }
}
