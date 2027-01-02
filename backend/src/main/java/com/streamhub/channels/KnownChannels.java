package com.streamhub.channels;

import java.util.HashMap;
import java.util.Map;
import java.util.Set;

/** Canais conhecidos e os nomes que as listas usam para eles: "Warner" e "Warner Channel" são o mesmo. É a mesma tabela dos apps. */
final class KnownChannels {
    private KnownChannels() {}

    /** Linhas "canal=nome,nome", sem espaço, acento nem marca de qualidade. "CNN" fica de fora: pode ser a brasileira. */
    private static final String ROWS = """
        a-and-e=a&e,ae agro-mais=agromais arte1=arte1 axn=axn band=band,tvband,bandeirantes band-internacional=bandinternacional band-news=bandnews,bandnewstv
        band-sports=bandsports bis=bis,canalbis box-kids-tv=boxkids,boxkidstv canal-brasil=canalbrasil canal-empreender=canalempreender canal-gov=canalgov
        canal-off=canaloff,off canal-rural=canalrural cancao-nova-tv=cancaonova,tvcancaonova cartoon-network=cartoonnetwork,cartoon cartoonito=cartoonito
        cine-canal=cinecanal cinemax=cinemax cnn-brasil=cnnbrasil cnn-brasil-money=cnnmoney,cnnbrasilmoney difusora=difusora,tvdifusora discovery-kids=discoverykids
        discovery-turbo=discoveryturbo dreamworks-channel=dreamworks,dreamworkschannel dumdum=dumdum espn-4=espn4 espn-5=espn5 espn-extra=espnextra fish-tv=fishtv
        fox-sports-2=foxsports2 futura=futura,canalfutura ge-tv=getv globo=globo,tvglobo,redeglobo globo-news=globonews globoplay-novelas=globoplaynovelas,viva,canalviva
        gloob=gloob gloobinho=gloobinho gnt=gnt hbo=hbo,hbo1 hbo-2=hbo2 hbo-family=hbofamily hbo-mundi=hbomundi hbo-plus=hboplus,hbo+ hbo-pop=hbopop
        hbo-signature=hbosignature hbo-xtreme=hboxtreme ideal-tv=idealtv jovem-pan-news=jovempannews,jpnews,tvjovempannews jovem-pan-tv=jovempan,jovempantv
        megapix=megapix modo-viagem=modoviagem multishow=multishow novo-tempo=novotempo,tvnovotempo paramount-network=paramount,paramountnetwork play-tv=playtv
        polishop=polishop premiere=premiere,premierefc,premiereclubes prime-box-brazil=primeboxbrazil,primeboxbrasil rbi=rbi,rbitv rbtv=rbtv
        record=record,recordtv,tvrecord rede-record=rederecord record-news=recordnews rede-21=rede21 rede-cnt=cnt,redecnt rede-gospel=redegospel rede-tv=redetv
        rede-vida=redevida ric-record=ricrecord,rictv rit=rit,rittv sabor-and-arte=saborearte,sabor&arte sbt=sbt,tvsbt sbt-news=sbtnews shoptime=shoptime
        sony-channel=sony,sonychannel,canalsony sony-movies=sonymovies space=space sportv=sportv,sportv1 sportv2=sportv2 sportv3=sportv3 star-channel=starchannel
        studio-universal=studiouniversal tcm=tcm tele-cine-action=telecineaction tele-cine-cult=telecinecult tele-cine-fun=telecinefun tele-cine-pipoca=telecinepipoca
        tele-cine-premium=telecinepremium tele-cine-touch=telecinetouch terraviva=terraviva times-brasil-cnbc=timesbrasil,timesbrasilcnbc,cnbcbrasil tnt=tnt
        tnt-series=tntseries tooncast=tooncast trace-brasil=tracebrasil,tracebrazuca tv-aparecida=tvaparecida,aparecida tv-bahia=tvbahia tv-brasil=tvbrasil
        tv-camara=tvcamara tv-cultura=tvcultura,cultura tv-escola=tvescola tv-gazeta=tvgazeta,gazeta tv-meio=tvmeio tv-pai-eterno=tvpaieterno,paieterno
        tv-ra-tim-bum=tvratimbum,ratimbum tv-senado=tvsenado tv-sim=tvsim universal-tv=universal,universaltv,universalchannel usa=usa,usanetwork
        warner-channel=warner,warnerchannel,warnertv woohoo=woohoo x-sports=xsports zoomoo=zoomoo,zoomookids
        animal-planet=animalplanet discovery-home-and-health=discoveryhomehealth,discoveryhome&health,discoveryh&h,discoveryhh,homehealth,home&health
        discovery-theater-hd=discoverytheater disney-channel=disneychannel disney-jr=disneyjr,disneyjunior disney-xd=disneyxd espn=espn,espn1 espn-2=espn2 espn-3=espn3
        espn-6=espn6 espn-7=espn7 film-and-arts=film&arts,filmarts,filmandarts fox-sports=foxsports,foxsports1 fx=fx history-channel=history,historychannel,thehistorychannel
        history-channel-2=history2,h2 nat-geo-kids=natgeokids national-geographic=natgeo,nationalgeographic national-geographic-wild=natgeowild nickelodeon=nickelodeon,nick
        star-life=starlife tnt-novelas=tntnovelas tnt-sports=tntsports
        amc=amc baby-tv=babytv boomerang=boomerang comedy-central=comedycentral discovery-channel=discovery,discoverychannel discovery-science=discoveryscience
        discovery-world-hd=discoveryworld euro-channel=eurochannel food-network=foodnetwork golf-channel=golfchannel hgtv=hgtv lifetime=lifetime mtv=mtv mtv-hits=mtvhits
        nba-tv=nbatv nick-jr=nickjr nick-music=nickmusic syfy=syfy tlc=tlc
        bbc-world-news=bbcworldnews,bbcnews cnn-international=cnninternational dazn=dazn dazn1=dazn1 dazn2=dazn2 dw=dw fashion-tv=fashiontv
        investigation-discovery=investigationdiscovery,investigacaodiscovery,discoveryid,id travel-channel=travelchannel tv5-monde=tv5monde,tv5
        adult-swim=adultswim e-entertainment=e,eentertainment,canale teen-nick=teennick love-nature=lovenature
        """;

    static final Map<String, String> BY_NAME = read();

    private static Map<String, String> read() {
        Map<String, String> out = new HashMap<>();
        for (String row : ROWS.trim().split("\\s+")) {
            int eq = row.indexOf('=');
            for (String name : row.substring(eq + 1).split(",")) out.put(name, row.substring(0, eq));
        }
        return Map.copyOf(out);
    }

    /** Redes com afiliadas ("Globo SP", "SBT Rio") ou canais numerados ("Premiere 3"). */
    static final Set<String> NETWORKS = Set.of("globo", "tvglobo", "redeglobo", "sbt", "tvsbt", "record", "recordtv", "tvrecord", "band", "tvband", "redetv",
        "tvcultura", "premiere", "premierefc", "premiereclubes");
}
