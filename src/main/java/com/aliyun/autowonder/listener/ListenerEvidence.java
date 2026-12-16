package com.aliyun.autowonder.listener;

import com.aliyun.autowonder.common.error.BizException;
import com.aliyun.autowonder.json.JSON;
import com.aliyun.autowonder.json.JSONObject;

import java.math.BigDecimal;
import java.util.*;

import static com.aliyun.autowonder.listener.ListenerRules.*;

/** Deterministic records only: never infer a missing key by joining separate artifacts or rows. */
final class ListenerEvidence {
    private ListenerEvidence() {}
    record Document(String path,String text) {}
    record Selection(Map<String,JSONObject> targets,Set<String> issues) {}

    static Selection select(String template,JSONObject def,List<Document> documents) {
        var keys = keyTypes(def);
        if (keys.isEmpty()) return new Selection(Map.of(identity(template,Map.of()),new JSONObject()),Set.of());
        var primary = new JSONObject(Map.of("properties",def.getJSONArray("properties").toJavaList(JSONObject.class)
                .stream().filter(p->p.getBooleanValue("primaryKey")).toList()));
        Map<String,JSONObject> targets = new LinkedHashMap<>();
        Set<String> issues = new LinkedHashSet<>(), conflicts = new HashSet<>();
        for (var doc : documents) {
            var records = new ArrayList<JSONObject>();
            boolean markdown = !doc.path().toLowerCase(Locale.ROOT).endsWith(".json");
            try {
                if (markdown) tables(doc.text(),records);
                else collect(JSON.parse(doc.text()),records,0);
            } catch (com.aliyun.autowonder.json.JSONException | IllegalArgumentException | BizException invalid) {
                issues.add("INVALID_DOCUMENT");
                continue;
            }
            for (var row : records) {
                if (Collections.disjoint(row.keySet(),keys.keySet())) continue;
                String hash = null;
                try {
                    if (markdown) convert(row,primary);
                    hash = identity(template,new TreeMap<>(target(primary,row)));
                    if (conflicts.contains(hash)) continue;
                    if (markdown) convert(row,def);
                    var target = target(def,row);
                    var prior = targets.putIfAbsent(hash,target);
                    if (prior!=null && !prior.equals(target)) {
                        targets.remove(hash);
                        conflicts.add(hash);
                        issues.add("CONFLICTING_RECORDS");
                    }
                } catch (IllegalArgumentException | BizException invalid) {
                    if (hash!=null) {
                        conflicts.add(hash);
                        targets.remove(hash);
                    }
                    issues.add("INVALID_RECORD");
                }
            }
        }
        return new Selection(targets,issues);
    }

    private static String identity(String template,Map<String,Object> key) {
        return ListenerService.digest(JSON.toJSONString(List.of(template,key)));
    }

    private static void collect(Object value,List<JSONObject> out,int depth) {
        require(depth<32 && out.size()<2048,"evidence");
        if (value instanceof JSONObject row) {
            out.add(row);
            for (Object child : row.values()) collect(child,out,depth+1);
        } else if (value instanceof List<?> rows) {
            for (Object child : rows) collect(child,out,depth+1);
        }
    }

    private static List<String> cells(String line) {
        String body = line.strip();
        if (body.startsWith("|")) body = body.substring(1);
        if (body.endsWith("|")) body = body.substring(0,body.length()-1);
        return Arrays.stream(body.split("\\|",-1)).map(String::strip)
                .map(s -> s.length()>1 && s.startsWith("`") && s.endsWith("`") ? s.substring(1,s.length()-1) : s)
                .toList();
    }

    private static void tables(String text,List<JSONObject> out) {
        var lines = text.lines().toList();
        boolean fenced = false;
        for (int n=0;n+1<lines.size();n++) {
            String line = lines.get(n).strip();
            if (line.startsWith("```") || line.startsWith("~~~")) { fenced = !fenced; continue; }
            if (fenced || !line.contains("|") || !lines.get(n+1).contains("|")) continue;
            var header = cells(line);
            var divider = cells(lines.get(n+1));
            if (divider.size()!=header.size() || !divider.stream().allMatch(s->s.matches(":?-{3,}:?"))) continue;
            require(new HashSet<>(header).size()==header.size(),"header");
            n++;
            while (n+1<lines.size() && lines.get(n+1).contains("|")) {
                var values = cells(lines.get(++n));
                require(values.size()==header.size() && out.size()<2048,"row");
                var row = new JSONObject();
                for (int k=0;k<header.size();k++) {
                    if (!values.get(k).isBlank()) row.put(header.get(k),values.get(k));
                }
                out.add(row);
            }
        }
    }

    private static void convert(JSONObject row,JSONObject def) {
        for (var prop : def.getJSONArray("properties").toJavaList(JSONObject.class)) {
            String name = prop.getString("name");
            if (!(row.get(name) instanceof String raw)) continue;
            switch (prop.getString("type")) {
                case "integer","number" -> row.put(name,new BigDecimal(raw));
                case "boolean" -> {
                    require("true".equalsIgnoreCase(raw) || "false".equalsIgnoreCase(raw),name);
                    row.put(name,Boolean.valueOf(raw));
                }
            }
        }
    }
}
