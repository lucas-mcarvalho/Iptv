package com.streamhub.channels;

import java.io.IOException;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.springframework.boot.json.JsonParserFactory;

import com.streamhub.config.J;

/**
 * Cliente de portal Stalker/MAG (mesma lógica do app Android). O usuário cadastra o **seu** portal e o **seu** MAC; aqui
 * fazemos o handshake (MAC no cookie, User-Agent de MAG), varremos filmes (vod) e canais (itv) página a página e, na hora
 * de tocar, resolvemos o endereço real com `create_link`. Séries (estrutura muito variável entre portais) ainda não.
 */
final class Stalker {
    private Stalker() {}

    static final String VOD = "stalker://vod/";
    static final String ITV = "stalker://itv/";
    static final Pattern MAC = Pattern.compile("^([0-9A-F]{2}:){5}[0-9A-F]{2}$");

    private static final String UA =
        "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3";
    private static final int MAX_PAGES = 2000;

    /** GET que devolve o corpo como texto (o ChannelService valida o endereço contra a rede local). */
    @FunctionalInterface
    interface Fetcher {
        String get(String url, Map<String, String> headers) throws IOException, InterruptedException;
    }

    private record Session(String api, String root, String token) {}

    private static final ConcurrentHashMap<String, Session> SESSIONS = new ConcurrentHashMap<>();

    private static String enc(String s) { return URLEncoder.encode(s, StandardCharsets.UTF_8); }

    /** Endereço guardado no catálogo para cada item; o proxy resolve com `create_link` antes de tocar. */
    static String url(String type, String cmd) { return "stalker://" + type + "/?c=" + enc(cmd); }

    record Ref(String type, String cmd) {}

    static Ref parse(String url) {
        String type = url.startsWith(VOD) ? "vod" : "itv";
        int q = url.indexOf("?c=");
        return new Ref(type, q < 0 ? "" : URLDecoder.decode(url.substring(q + 3), StandardCharsets.UTF_8));
    }

    static String normalizeMac(String mac) { return mac == null ? "" : mac.trim().toUpperCase().replace('-', ':'); }

    private static String root(String portal) throws IOException {
        Matcher m = Pattern.compile("^(https?://[^/]+)", Pattern.CASE_INSENSITIVE).matcher(portal.trim());
        if (!m.find()) throw new IOException("Portal inválido (precisa começar com http:// ou https://)");
        return m.group(1);
    }

    private static List<String> apiCandidates(String portal) throws IOException {
        String root = root(portal);
        return List.of(root + "/portal.php", root + "/server/load.php", root + "/stalker_portal/server/load.php", root + "/c/portal.php");
    }

    private static String call(Fetcher http, String url, String root, String mac, String token) throws IOException, InterruptedException {
        Map<String, String> h = new LinkedHashMap<>();
        h.put("User-Agent", UA);
        h.put("Referer", root + "/c/");
        h.put("Accept", "*/*");
        h.put("X-User-Agent", "Model: MAG250; Link: WiFi");
        h.put("Cookie", "mac=" + enc(mac) + "; stb_lang=en; timezone=Europe/London");
        if (token != null) h.put("Authorization", "Bearer " + token);
        return http.get(url, h);
    }

    private static Object js(String body) {
        try {
            return JsonParserFactory.getJsonParser().parseMap(body).get("js");
        } catch (Exception e) {
            return null;
        }
    }

    private static Session session(Fetcher http, String portal, String mac) throws IOException, InterruptedException {
        String key = portal + "|" + mac;
        Session cached = SESSIONS.get(key);
        if (cached != null) return cached;
        String root = root(portal);
        Exception last = null;
        for (String api : apiCandidates(portal)) {
            try {
                String token = J.str(J.map(js(call(http, api + "?type=stb&action=handshake&token=&JsHttpRequest=1-xml", root, mac, null))).get("token"));
                if (token == null || token.isBlank()) continue;
                // alguns portais só liberam o catálogo depois do get_profile (falha aqui não é fatal)
                try { call(http, api + "?type=stb&action=get_profile&JsHttpRequest=1-xml", root, mac, token); } catch (IOException e) { /* segue */ }
                Session s = new Session(api, root, token);
                SESSIONS.put(key, s);
                return s;
            } catch (IOException e) {
                last = e;
            }
        }
        throw new IOException("Não foi possível conectar ao portal (handshake). Confira o portal e o MAC.", last);
    }

    private static void invalidate(String portal, String mac) { SESSIONS.remove(portal + "|" + mac); }

    private static List<String[]> categories(Fetcher http, Session s, String mac, String type) throws IOException, InterruptedException {
        String action = type.equals("itv") ? "get_genres" : "get_categories";
        List<String[]> out = new ArrayList<>();
        for (Map<String, Object> o : J.maps(js(call(http, s.api() + "?type=" + type + "&action=" + action + "&JsHttpRequest=1-xml", s.root(), mac, s.token())))) {
            String id = blank(J.str(o.get("id"))) ? J.str(o.get("category_id")) : J.str(o.get("id"));
            if (blank(id) || id.equals("*")) continue;
            String title = !blank(J.str(o.get("title"))) ? J.str(o.get("title")) : !blank(J.str(o.get("name"))) ? J.str(o.get("name")) : "Outros";
            out.add(new String[] {id, title});
        }
        return out;
    }

    private static boolean blank(String s) { return s == null || s.isBlank(); }

    /** Varre o portal e entrega cada filme e canal como item da lista. */
    static void walk(Fetcher http, String portal, String mac, Consumer<M3uParser.Entry> onEntry) throws IOException, InterruptedException {
        Session s = session(http, portal, mac);
        for (String type : List.of("vod", "itv")) {
            String param = type.equals("itv") ? "genre" : "category";
            List<String[]> cats;
            try { cats = categories(http, s, mac, type); } catch (IOException e) { cats = List.of(); }
            if (cats.isEmpty()) cats = List.<String[]>of(new String[] {"*", type.equals("itv") ? "Canais" : "Filmes"});
            for (String[] cat : cats) {
                int seen = 0;
                for (int page = 1; page <= MAX_PAGES; page++) {
                    String body;
                    try {
                        body = call(http, s.api() + "?type=" + type + "&action=get_ordered_list&" + param + "=" + enc(cat[0]) + "&p=" + page + "&JsHttpRequest=1-xml",
                            s.root(), mac, s.token());
                    } catch (IOException e) {
                        invalidate(portal, mac);
                        break;
                    }
                    Map<String, Object> data = J.map(js(body));
                    List<Map<String, Object>> items = J.maps(data.get("data"));
                    if (items.isEmpty()) break;
                    for (Map<String, Object> o : items) {
                        String cmd = J.str(o.get("cmd"));
                        if (blank(cmd)) continue;
                        String name = !blank(J.str(o.get("name"))) ? J.str(o.get("name")) : !blank(J.str(o.get("o_name"))) ? J.str(o.get("o_name")) : "Sem nome";
                        String logo = null;
                        for (String k : List.of("screenshot_uri", "cover", "logo", "pic")) {
                            String v = J.str(o.get(k));
                            if (v != null && (v.startsWith("http://") || v.startsWith("https://"))) { logo = v; break; }
                        }
                        onEntry.accept(new M3uParser.Entry(name.trim(), logo, cat[1], url(type, cmd)));
                        seen++;
                    }
                    Object total = data.get("total_items");
                    int t = total instanceof Number n ? n.intValue() : total != null ? parseInt(total.toString(), seen) : seen;
                    if (seen >= t) break;
                }
            }
        }
    }

    private static int parseInt(String s, int fallback) {
        try { return Integer.parseInt(s.trim()); } catch (NumberFormatException e) { return fallback; }
    }

    /** Endereço tocável de um item (o `cmd` guardado não é tocável direto). */
    static String createLink(Fetcher http, String portal, String mac, String type, String cmd) throws IOException, InterruptedException {
        for (int attempt = 0; attempt < 2; attempt++) {
            Session s = session(http, portal, mac);
            try {
                String body = call(http, s.api() + "?type=" + type + "&action=create_link&cmd=" + enc(cmd)
                    + "&JsHttpRequest=1-xml&forced_storage=undefined&disable_ad=0", s.root(), mac, s.token());
                String resolved = J.str(J.map(js(body)).get("cmd"));
                if (blank(resolved)) throw new IOException("o portal não devolveu o link do vídeo");
                // costuma vir como "ffmpeg http://..." ou "http://..."
                int i = resolved.indexOf("http");
                return (i >= 0 ? resolved.substring(i) : resolved).trim();
            } catch (IOException e) {
                invalidate(portal, mac);
                if (attempt == 1) throw e;
            }
        }
        throw new IOException("não foi possível obter o link do vídeo");
    }
}
