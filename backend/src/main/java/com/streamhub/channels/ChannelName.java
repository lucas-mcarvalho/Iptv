package com.streamhub.channels;

import java.text.Normalizer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Nome de canal sem as marcas de qualidade. As listas repetem o mesmo canal ("Globo SP FHD", "Globo SP HD ¹",
 * "Globo SP [H265]") e os guias o chamam de "BR - Globo SP": a chave é a mesma para todos.
 */
final class ChannelName {
    private ChannelName() {}

    private static final Pattern BRACKETS = Pattern.compile("[\\[(][^\\])]*[\\])]");
    private static final Pattern QUALITY = Pattern.compile("\\b(8k|4k|uhd|fhd|full ?hd|hd|sd|hdr|hevc|h\\.?26[45]|x26[45]|2160p|1080p|720p|480p|360p|alt)\\b");
    private static final Pattern SUPERSCRIPT = Pattern.compile("[¹²³⁴⁵⁶⁷⁸⁹⁰]");
    private static final Pattern COUNTRY = Pattern.compile("^(br|bra|brasil|pt)\\s*[-|:]\\s*");

    /** `label`: qualidade como aparece na lista ("FHD", "HD"…; vazio se não informa). `rank`: preferência ao escolher a versão principal. */
    record Quality(String label, int rank) {}

    private static String plain(String s) {
        String t = SUPERSCRIPT.matcher(s == null ? "" : s).replaceAll(" ");
        return Normalizer.normalize(t, Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase();
    }

    static String key(String name) {
        String t = COUNTRY.matcher(plain(name).trim()).replaceFirst("");
        t = QUALITY.matcher(BRACKETS.matcher(t).replaceAll(" ")).replaceAll(" ");
        String k = t.replaceAll("[^a-z0-9+&]+", "");
        return k.isEmpty() ? plain(name).replaceAll("\\s+", "") : k;
    }

    /** "GLOBO SP FHD ¹" → "GLOBO SP": o nome sem as marcas, com as letras como estão na lista. */
    static String display(String name) {
        String t = SUPERSCRIPT.matcher(name).replaceAll(" ");
        t = Pattern.compile("[\\[(]\\s*(?:\\d{3,4}[pi]|[^\\])]*(?:blocked|24/7|h\\.?26[45]|hd)[^\\])]*)\\s*[\\])]", Pattern.CASE_INSENSITIVE).matcher(t).replaceAll(" ");
        t = Pattern.compile(QUALITY.pattern(), Pattern.CASE_INSENSITIVE).matcher(t).replaceAll(" ").replaceAll("\\s+", " ").replaceAll("[\\s\\-|:.]+$", "").trim();
        return t.isEmpty() ? name.trim() : t;
    }

    /** H.265 fica por último: a maioria dos navegadores não toca. */
    static Quality quality(String name) {
        String t = plain(name);
        boolean h265 = t.matches(".*\\b(h\\.?265|x265|hevc)\\b.*");
        String label;
        int rank;
        if (has(t, "8k|4k|uhd|2160p")) { label = "4K"; rank = 2; }
        else if (has(t, "fhd|full ?hd|1080p")) { label = "Full HD"; rank = 5; }
        else if (has(t, "hd|720p")) { label = "HD"; rank = 4; }
        else if (has(t, "sd|480p|360p")) { label = "SD"; rank = 1; }
        else { label = ""; rank = 3; }
        if (h265) { label = label.isEmpty() ? "H.265" : label + " H.265"; rank -= 10; }
        return new Quality(label, rank);
    }

    private static boolean has(String text, String words) {
        Matcher m = Pattern.compile("\\b(" + words + ")\\b").matcher(text);
        return m.find();
    }
}
