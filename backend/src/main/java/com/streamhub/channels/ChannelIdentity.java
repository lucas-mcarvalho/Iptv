package com.streamhub.channels;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Reconhece o mesmo canal em listas diferentes (as mesmas regras dos apps). Primeiro pelo nome, sem acentos, marcas de
 * qualidade e o prefixo "BR:"; depois pelo código do guia (`tvg-id`), que só junta nomes parecidos, porque muitas listas
 * repetem o mesmo código em canais diferentes. Na dúvida, não junta.
 */
final class ChannelIdentity {
    private ChannelIdentity() {}

    /** Um item de uma lista; `at` é a posição dele no que foi entregue para agrupar. */
    record Named(String name, String tvgId, long source) {}

    private static final Pattern SUPERSCRIPT = Pattern.compile("[¹²³⁴⁵⁶⁷⁸⁹⁰]");
    private static final Pattern COUNTRY = Pattern.compile("^[^a-z0-9]*(?:pt-br|brazil|brasil|bra|br)\\s*[^a-z0-9\\s+&][^a-z0-9]*");
    private static final Pattern BRACKETS = Pattern.compile("[\\[(]([^\\])]*)[\\])]");
    private static final Pattern MARKS = Pattern.compile("\\b(?:8k|4k|uhd|ultra ?hd|fhd|full ?hd|hdtv|hd|sd|hdr(?:10)?|hevc|h\\.?\\s?26[45]|x26[45]"
        + "|(?:2160|1440|1080|720|576|540|480|360)[pi]|\\d{2} ?fps|fps|alt)\\b");
    private static final Pattern TOKEN = Pattern.compile("[a-z0-9+&]+");
    private static final Pattern DIGITS = Pattern.compile("\\d+");
    private static final Pattern ONLY_DIGITS = Pattern.compile("[\\d.\\-_]*");

    /** O que dentro de colchetes não muda o canal: "[H265]", "(Geo-blocked)", "[24/7]", "(BR)". */
    private static final Set<String> NOISE = Set.of("geo", "blocked", "not", "24", "7", "24h", "backup", "reserva", "br", "bra", "brasil", "brazil", "pt", "vip",
        "dub", "dublado", "d", "multi", "audio", "ao", "vivo", "live", "online", "offline", "m3u8", "ts", "hls");

    /** Nomes diferentes para a mesma rede, no começo do nome. */
    private static final String[][] NETWORK_START = {{"redeglobo", "globo"}, {"tvglobo", "globo"}, {"rederecord", "record"}, {"tvrecord", "record"},
        {"recordtv", "record"}, {"bandeirantes", "band"}, {"redeband", "band"}, {"tvband", "band"}, {"tvsbt", "sbt"}};

    private static final Map<String, String> STATES = states("acre ac alagoas al amapa ap amazonas am bahia ba ceara ce distritofederal df brasilia df espiritosanto es "
        + "goias go maranhao ma matogrosso mt matogrossodosul ms minasgerais mg minas mg para pa paraiba pb parana pr pernambuco pe piaui pi riodejaneiro rj rio rj "
        + "riograndedonorte rn riograndedosul rs rondonia ro roraima rr santacatarina sc saopaulo sp sergipe se tocantins to");
    private static final Set<String> UFS = Set.copyOf(STATES.values());

    /** Palavras que não distinguem um canal (só valem quando o código do guia também é o mesmo). */
    private static final Set<String> GENERIC = Set.of("tv", "canal", "channel", "rede", "network", "the", "brasil", "brazil", "br", "e", "and", "&", "de", "do", "da");

    private static Map<String, String> states(String pairs) {
        String[] p = pairs.split(" ");
        Map<String, String> out = new HashMap<>();
        for (int i = 0; i < p.length; i += 2) out.put(p[i], p[i + 1]);
        return Map.copyOf(out);
    }

    private static String plain(String s) {
        String t = SUPERSCRIPT.matcher(s == null ? "" : s).replaceAll(" ");
        t = Normalizer.normalize(t, Normalizer.Form.NFKD).replaceAll("\\p{M}", "").toLowerCase(Locale.ROOT);
        return SUPERSCRIPT.matcher(t).replaceAll(" ");
    }

    private static List<String> words(String text) {
        List<String> out = new ArrayList<>();
        Matcher m = TOKEN.matcher(text);
        while (m.find()) out.add(m.group());
        return out;
    }

    /** Palavras do nome, já sem o que não faz parte dele. */
    private static List<String> tokens(String name) {
        String text = BRACKETS.matcher(COUNTRY.matcher(plain(name)).replaceFirst("")).replaceAll(m -> {
            List<String> inside = words(MARKS.matcher(m.group(1)).replaceAll(" "));
            inside.removeIf(NOISE::contains);
            if (inside.isEmpty()) return " ";
            if (inside.size() == 1 && inside.get(0).chars().allMatch(Character::isDigit)) return " opcao" + inside.get(0) + " "; // "ESPN (2)" não é a ESPN 2
            if (inside.get(0).equals("l") || inside.get(0).equals("legendado")) return " leg ";
            return " " + String.join(" ", inside) + " ";
        });
        List<String> out = words(MARKS.matcher(text).replaceAll(" "));
        out.removeIf(w -> w.chars().noneMatch(Character::isLetterOrDigit));
        return out;
    }

    /** "Globo São Paulo" → "globosp"; só para redes com afiliadas. */
    private static List<String> region(List<String> t) {
        for (int n = t.size() - 1; n >= 1; n--) {
            if (!KnownChannels.NETWORKS.contains(String.join("", t.subList(0, n)))) continue;
            String rest = String.join("", t.subList(n, t.size()));
            String uf = STATES.get(rest);
            if (uf == null && rest.length() >= 2 && UFS.contains(rest.substring(0, 2)) && rest.substring(0, 2).equals(STATES.get(rest.substring(2)))) uf = rest.substring(0, 2);
            if (uf == null) return t;
            List<String> out = new ArrayList<>(t.subList(0, n));
            out.add(uf);
            return out;
        }
        return t;
    }

    private static String join(List<String> t) {
        String k = String.join("", region(t));
        for (String[] s : NETWORK_START) if (k.startsWith(s[0])) { k = s[1] + k.substring(s[0].length()); break; }
        String known = KnownChannels.BY_NAME.get(k);
        if (known == null) known = KnownChannels.BY_NAME.get(k.replace("&", ""));
        return known != null ? known : k;
    }

    private static String id(String name, List<String> tokens) {
        String k = join(tokens);
        return k.isEmpty() ? plain(name).replace(" ", "") : k;
    }

    /** Identidade do canal pelo nome: igual em todas as listas que o chamam de um jeito parecido. */
    static String of(String name) { return id(name, tokens(name)); }

    /** O mesmo canal: as identidades que ele tem nas listas e as posições dos itens, na ordem em que aparecem. */
    record Group(Set<String> ids, List<Integer> items) {}

    private static final class Node {
        final List<String> words;
        final List<Integer> items = new ArrayList<>(3);
        final Set<String> ids = new LinkedHashSet<>();
        final List<List<String>> names = new ArrayList<>(2);
        Node into;

        Node(String id, List<String> words) {
            this.words = words;
            ids.add(id);
            names.add(words);
        }

        Node root() {
            Node n = this;
            while (n.into != null) n = n.into;
            return n;
        }

        void take(Node other) {
            Node x = root(), y = other.root();
            if (x == y) return;
            x.items.addAll(y.items);
            x.ids.addAll(y.ids);
            x.names.addAll(y.names);
            y.into = x;
        }
    }

    /** Junta os itens por canal, na ordem em que os canais aparecem. */
    static List<Group> group(List<Named> entries) {
        Map<String, Node> nodes = new LinkedHashMap<>();
        Map<String, Node> byName = new HashMap<>();
        for (int i = 0; i < entries.size(); i++) {
            byName.computeIfAbsent(entries.get(i).name(), name -> {
                List<String> t = tokens(name);
                return nodes.computeIfAbsent(id(name, t), k -> new Node(k, t));
            }).items.add(i);
        }
        // "BR ESPN", sem separador: só é prefixo se existe uma "ESPN"
        for (Node n : nodes.values()) {
            if (n.words.size() < 2 || !n.words.get(0).equals("br")) continue;
            Node same = nodes.get(join(n.words.subList(1, n.words.size())));
            if (same != null) same.take(n);
        }
        byGuide(nodes.values(), entries);
        return nodes.values().stream().filter(n -> n.into == null).map(n -> new Group(n.ids, n.items.stream().sorted().toList()))
            .sorted((a, b) -> Integer.compare(a.items().get(0), b.items().get(0))).toList();
    }

    /** "GloboSP.br@HD" → "globosp". Códigos só com números são internos de cada painel e não servem. */
    private static String guideId(String raw) {
        if (raw == null) return null;
        String id = raw.trim().split("@", 2)[0].toLowerCase(Locale.ROOT);
        if (id.endsWith(".br")) id = id.substring(0, id.length() - 3);
        return ONLY_DIGITS.matcher(id).matches() ? null : id;
    }

    private static void byGuide(Collection<Node> all, List<Named> entries) {
        Map<String, Map<Long, Set<Node>>> codes = new LinkedHashMap<>();
        for (Node n : all) {
            Node r = n.root();
            if (r != n) continue;
            for (int i : r.items) {
                String id = guideId(entries.get(i).tvgId());
                if (id != null) codes.computeIfAbsent(id, k -> new LinkedHashMap<>()).computeIfAbsent(entries.get(i).source(), k -> new LinkedHashSet<>()).add(r);
            }
        }
        for (Map<Long, Set<Node>> lists : codes.values()) {
            Set<Node> good = new LinkedHashSet<>();
            // a lista que usa o código em canais diferentes ("Telecine.br" em todos) não serve de prova
            for (Set<Node> l : lists.values()) if (l.size() == 1 || l.size() <= 8 && l.stream().allMatch(a -> l.stream().allMatch(b -> a == b || alike(a, b)))) good.addAll(l);
            List<Node> list = new ArrayList<>(good);
            for (int i = 1; i < list.size(); i++) {
                for (int j = 0; j < i; j++) if (alike(list.get(i).root(), list.get(j).root())) { list.get(j).take(list.get(i)); break; }
            }
        }
    }

    private static boolean alike(Node a, Node b) { return a.names.stream().allMatch(x -> b.names.stream().allMatch(y -> alike(x, y))); }

    private static List<String> numbers(List<String> t) {
        List<String> out = new ArrayList<>();
        Matcher m = DIGITS.matcher(String.join(" ", t));
        while (m.find()) if (!m.group().equals("1")) out.add(m.group());
        return out;
    }

    private static Set<String> place(List<String> t) {
        Set<String> out = new HashSet<>();
        region(t).stream().skip(1).filter(UFS::contains).forEach(out::add);
        return out;
    }

    private static List<String> core(List<String> t) {
        List<String> out = new ArrayList<>();
        for (String w : t) for (String p : w.split("&")) if (!p.isEmpty() && !GENERIC.contains(p)) out.add(p);
        return out.isEmpty() ? t : out;
    }

    /** Dois nomes com o mesmo código do guia podem ser o mesmo canal? Número ou região diferente: nunca. */
    static boolean alike(List<String> a, List<String> b) {
        if (!numbers(a).equals(numbers(b)) || !place(a).equals(place(b)) || a.contains("leg") != b.contains("leg")) return false;
        List<String> x = core(a), y = core(b);
        String jx = String.join("", x), jy = String.join("", y);
        if (jx.equals(jy)) return true;
        if (x.size() > 1 && x.size() == y.size()) { // "Nat Geo", "Discovery H&H"
            boolean all = true;
            for (int i = 0; i < x.size() && all; i++) all = x.get(i).startsWith(y.get(i)) || y.get(i).startsWith(x.get(i));
            if (all) return true;
        }
        return Math.min(jx.length(), jy.length()) >= 6 && oneTypo(jx, jy);
    }

    private static boolean oneTypo(String a, String b) {
        if (Math.abs(a.length() - b.length()) > 1) return false;
        int i = 0, n = Math.min(a.length(), b.length());
        while (i < n && a.charAt(i) == b.charAt(i)) i++;
        if (a.length() == b.length()) return i == n || a.substring(i + 1).equals(b.substring(i + 1));
        return a.length() > b.length() ? a.substring(i + 1).equals(b.substring(i)) : a.substring(i).equals(b.substring(i + 1));
    }
}
