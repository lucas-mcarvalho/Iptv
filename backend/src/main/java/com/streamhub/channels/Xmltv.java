package com.streamhub.channels;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;

import javax.xml.stream.XMLInputFactory;
import javax.xml.stream.XMLStreamConstants;
import javax.xml.stream.XMLStreamException;
import javax.xml.stream.XMLStreamReader;

/** Leitor de guias de programação no formato XMLTV (.xml ou .xml.gz), em fluxo: só guarda a janela pedida. */
final class Xmltv {
    private Xmltv() {}

    /** Horários em milissegundos (época). */
    record Programme(long start, long stop, String title, String sub, String desc, String image, String category) {}

    /** `byId`: programas em ordem, pelo id do canal (minúsculo). `names`: nome simplificado ({@link ChannelName#key}) → id. */
    record Guide(Map<String, List<Programme>> byId, Map<String, String> names) {
        static final Guide EMPTY = new Guide(Map.of(), Map.of());

        /** Programação do canal pelo `tvg-id` da lista ou, sem ele, pelo nome. Vazio se o guia não o conhece. */
        List<Programme> find(String tvgId, String name) {
            if (tvgId != null && !tvgId.isBlank()) {
                List<Programme> l = byId.get(id(tvgId));
                if (l != null) return l;
            }
            String k = ChannelName.key(name);
            String at = names.get(k);
            if (at == null && k.length() > 3 && k.endsWith("1") && !Character.isDigit(k.charAt(k.length() - 2))) at = names.get(k.substring(0, k.length() - 1)); // "SPORTV 1" = "SporTV"
            return at == null ? List.of() : byId.getOrDefault(at, List.of());
        }
    }

    private static final long MAX_XML_BYTES = 600L * 1024 * 1024;
    private static final int MAX_DESC = 500;
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("yyyyMMddHHmmss");

    /** "GloboSP.br@SD" → "globosp.br" (a iptv-org acrescenta a transmissão depois do @). */
    static String id(String raw) { return raw.trim().split("@", 2)[0].toLowerCase(); }

    /** "20261230003000 +0000" → época em ms; `-1` se não der para ler. Sem fuso, vale UTC. */
    static long time(String raw) {
        if (raw == null) return -1;
        String[] p = raw.trim().split("\\s+", 2);
        String digits = p[0].replaceAll("\\D", "");
        if (digits.length() < 12) return -1;
        digits = (digits + "00").substring(0, 14);
        try {
            ZoneOffset zone = p.length > 1 && p[1].matches("[+-]\\d{4}") ? ZoneOffset.of(p[1]) : ZoneOffset.UTC;
            return LocalDateTime.parse(digits, TIME).toInstant(zone).toEpochMilli();
        } catch (RuntimeException e) {
            return -1;
        }
    }

    static Guide parse(InputStream raw, long from, long to) throws IOException {
        BufferedInputStream in = new BufferedInputStream(raw, 64 * 1024);
        in.mark(4);
        boolean gz = in.read() == 0x1f && in.read() == 0x8b;
        in.reset();
        XMLInputFactory f = XMLInputFactory.newFactory();
        f.setProperty(XMLInputFactory.SUPPORT_DTD, false);
        f.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false);
        Map<String, List<Programme>> byId = new HashMap<>();
        Map<String, String> names = new HashMap<>();
        Map<String, String> aliases = new HashMap<>();
        try {
            XMLStreamReader x = f.createXMLStreamReader(new Capped(gz ? new GZIPInputStream(in, 64 * 1024) : in));
            while (x.hasNext()) {
                if (x.next() != XMLStreamConstants.START_ELEMENT) continue;
                if (x.getLocalName().equals("channel")) channel(x, names, aliases);
                else if (x.getLocalName().equals("programme")) programme(x, from, to, byId);
            }
            x.close();
        } catch (XMLStreamException e) {
            // guia cortado no meio: o que já foi lido serve; nada lido é erro
            if (byId.isEmpty()) throw new IOException("o arquivo não é um guia XMLTV válido");
        }
        aliases.forEach(names::putIfAbsent);
        names.values().removeIf(id -> !byId.containsKey(id));
        for (List<Programme> l : byId.values()) l.sort(Comparator.comparingLong(Programme::start));
        return new Guide(byId, names);
    }

    private static void channel(XMLStreamReader x, Map<String, String> names, Map<String, String> aliases) throws XMLStreamException {
        String id = x.getAttributeValue(null, "id");
        if (id != null) names.putIfAbsent(ChannelName.key(id.replaceAll("\\.[a-z]{2}$", "")), id(id));
        while (x.hasNext()) {
            int ev = x.next();
            if (ev == XMLStreamConstants.END_ELEMENT && x.getLocalName().equals("channel")) return;
            if (ev != XMLStreamConstants.START_ELEMENT || !x.getLocalName().equals("display-name")) continue;
            String k = ChannelName.key(text(x));
            if (id == null || k.isEmpty()) continue;
            names.putIfAbsent(k, id(id));
            // "Globo Brasil" também é "Globo"; "RecordTV SP" também é "Record SP"
            if (k.endsWith("brasil") && k.length() > 8) {
                aliases.putIfAbsent(k.substring(0, k.length() - 6), id(id));
                aliases.putIfAbsent(k.substring(0, k.length() - 6).replace("tv", ""), id(id));
            }
            if (k.contains("tv") && k.length() > 6) aliases.putIfAbsent(k.replaceFirst("tv", ""), id(id));
        }
    }

    private static void programme(XMLStreamReader x, long from, long to, Map<String, List<Programme>> byId) throws XMLStreamException {
        long start = time(x.getAttributeValue(null, "start")), stop = time(x.getAttributeValue(null, "stop"));
        String channel = x.getAttributeValue(null, "channel");
        boolean keep = channel != null && start > 0 && stop > start && stop > from && start < to;
        String title = null, sub = null, desc = null, image = null, category = null;
        while (x.hasNext()) {
            int ev = x.next();
            if (ev == XMLStreamConstants.END_ELEMENT && x.getLocalName().equals("programme")) break;
            if (ev != XMLStreamConstants.START_ELEMENT || !keep) continue;
            switch (x.getLocalName()) {
                case "title" -> { String t = text(x); if (title == null) title = t; }
                case "sub-title" -> { String t = text(x); if (sub == null) sub = t; }
                case "desc" -> { String t = text(x); if (desc == null) desc = t; }
                case "category" -> { String t = text(x); if (category == null) category = t; }
                case "icon" -> { String s = x.getAttributeValue(null, "src"); if (image == null && s != null && s.startsWith("http")) image = s; }
                default -> { }
            }
        }
        if (!keep || title == null || title.isEmpty()) return;
        if (desc != null && desc.length() > MAX_DESC) desc = desc.substring(0, MAX_DESC).trim() + "…";
        byId.computeIfAbsent(id(channel), k -> new ArrayList<>()).add(new Programme(start, stop, title, blank(sub), blank(desc), image, blank(category)));
    }

    private static String blank(String s) { return s == null || s.isBlank() ? null : s; }

    private static String text(XMLStreamReader x) throws XMLStreamException {
        StringBuilder sb = new StringBuilder();
        for (int depth = 1; depth > 0 && x.hasNext();) {
            int ev = x.next();
            if (ev == XMLStreamConstants.START_ELEMENT) depth++;
            else if (ev == XMLStreamConstants.END_ELEMENT) depth--;
            else if (ev == XMLStreamConstants.CHARACTERS || ev == XMLStreamConstants.CDATA) sb.append(x.getText());
        }
        return sb.toString().replaceAll("\\s+", " ").trim();
    }

    /** Um .gz pequeno pode descomprimir em gigabytes: para no limite. */
    private static final class Capped extends java.io.FilterInputStream {
        private long left = MAX_XML_BYTES;
        Capped(InputStream in) { super(in); }
        @Override public int read() throws IOException { int b = super.read(); if (b >= 0) take(1); return b; }
        @Override public int read(byte[] b, int off, int len) throws IOException { int n = super.read(b, off, len); if (n > 0) take(n); return n; }
        private void take(int n) throws IOException { if ((left -= n) < 0) throw new IOException("guia grande demais"); }
    }
}
