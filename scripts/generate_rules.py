"""Generate PopShield's static MV3 declarativeNetRequest ruleset.

Combines:
1. Peter Lowe's Ad & Tracking Servers list (pgl.yoyo.org) when provided via --pgl
2. Categorized ad, analytics, tracking, video ad, consent, affiliate, A/B,
   email/live-chat, cryptominer, and OEM telemetry domains

Dual-use platform endpoints are strictly scoped with domainType="thirdParty"
and/or excludedInitiatorDomains so normal first-party browsing is unaffected.
main_frame is never included in resourceTypes.
"""

from __future__ import annotations

import argparse
import json
import re
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT_FILE = ROOT / "rules" / "network-rules.json"
PGL_URL = "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=nohtml&showintro=0&mimetype=plaintext"

SUBRESOURCE_TYPES = [
    "sub_frame",
    "stylesheet",
    "script",
    "image",
    "font",
    "object",
    "xmlhttprequest",
    "ping",
    "csp_report",
    "media",
    "websocket",
    "other",
]

# Root/core domains that must never appear as blanket blocks.
CORE_FORBIDDEN = {
    "google.com", "www.google.com", "accounts.google.com", "mail.google.com",
    "youtube.com", "www.youtube.com", "youtu.be", "youtube-nocookie.com",
    "music.youtube.com", "googlevideo.com", "googleapis.com", "gstatic.com",
    "facebook.com", "www.facebook.com", "messenger.com", "whatsapp.com",
    "instagram.com", "www.instagram.com", "meta.com", "threads.net",
    "microsoft.com", "login.microsoftonline.com", "login.live.com", "live.com",
    "outlook.com", "office.com", "msn.com", "bing.com",
    "apple.com", "appleid.apple.com", "icloud.com", "mzstatic.com",
    "amazon.com", "www.amazon.com", "amazonaws.com", "s3.amazonaws.com",
    "github.com", "raw.githubusercontent.com", "cloudflare.com",
    "stripe.com", "checkout.stripe.com", "paypal.com", "www.paypal.com",
    "app.sandbox.paypal.com", "midtrans.com", "app.midtrans.com",
    "xendit.co", "checkout.xendit.co", "auth0.com",
    "yahoo.com", "yahooinc.com", "twitter.com", "x.com", "reddit.com",
    "redditmedia.com", "tiktok.com", "tiktokv.com", "byteoversea.com",
    "pinterest.com", "licdn.com", "linkedin.com", "quora.com", "tumblr.com",
    "vk.com", "mail.ru", "yandex.ru", "yandex.net", "huawei.com", "hicloud.com",
    "xiaomi.com", "miui.com", "samsung.com", "vivo.com", "lenovo.com",
    "oppomobile.com", "realme.com", "realmemobile.com", "oneplus.cn",
    "oneplus.net", "lge.com", "lgappstv.com", "roku.com", "vizio.com",
    "adobe.com", "adobe.io", "wp.com", "sentry.io", "getsentry.com",
    "bugsnag.com", "newrelic.com", "appspot.com", "2o7.net",
    "mozilla.org", "mozilla.com", "superadblocktest.com", "snapchat.com",
    "unity3d.com", "brightcove.com", "branch.io", "crashlytics.com",
}

# Categorized ad, tracker, telemetry, consent, video-ad, affiliate, and risky domains.
EXTRA_BLOCK_DOMAINS = {
    # Ads & SSPs
    "adtago.s3.amazonaws.com", "analyticsengine.s3.amazonaws.com",
    "advice-ads.s3.amazonaws.com", "advertising-api-eu.amazon.com",
    "amazon-adsystem.com", "aan.amazon.com", "fls-na.amazon.com",
    "googlesyndication.com", "adservice.google.com", "googleadservices.com",
    "googletagservices.com", "doubleclick.net", "media.net",
    "ads30.adcolony.com", "adc3-launch.adcolony.com", "events3alt.adcolony.com",
    "wd.adcolony.com", "criteo.com", "static.criteo.net", "cdn.taboola.com",
    "trc.taboola.com", "images.taboola.com", "nr.taboola.com", "api.taboola.com",
    "log.outbrain.com", "widgets.outbrain.com", "odb.outbrain.com", "mgid.com",
    "bat.bing.com", "bingads.microsoft.com", "ads.microsoft.com",
    "propellerads.com", "propellerclick.com", "onclickads.net", "applovin.com",
    "vungle.com", "liftoff.io", "adnxs.com", "pubmatic.com", "openx.net",
    "rubiconproject.com", "casalemedia.com", "indexexchange.com", "htlbid.com",
    "spotxchange.com", "ads.yahoo.com", "advertising.yahoo.com",
    "analytics.query.yahoo.com", "udc.yahoo.com", "udcm.yahoo.com",
    "geo.yahoo.com", "log.fc.yahoo.com", "gemini.yahoo.com", "adtech.yahooinc.com",
    "unityads.unity3d.com", "metrika.yandex.ru", "adfox.yandex.ru",
    "adfstat.yandex.ru", "appmetrica.yandex.ru", "extmaps-api.yandex.net",
    "offerwall.yandex.net", "mc.yandex.ru", "advertising.yandex.ru",
    "live.chartboost.com", "init.supersonicads.com", "api.fyber.com",
    "inmobi.com", "ironsource.mobi", "outcome-ssp.supersonicads.com",
    "ads.youtube.com", "adsrvr.org", "smartyads.com", "ad.gt",
    "contextweb.com", "sharethrough.com", "stackadapt.com", "stickyadstv.com",
    "eb2.3lift.com", "tlx.3lift.com", "apex.go.sonobi.com", "c.gumgum.com",
    "a.teads.tv", "cdn.teads.tv", "cdn.kargo.com", "sync.kargo.com",
    "adroll.com", "pangleglobal.com", "doubleverify.com",
    "pixel.adsafeprotected.com", "static.adsafeprotected.com",
    "fw.adsafeprotected.com", "insightexpressai.com",

    # Analytics
    "analytics.google.com", "google-analytics.com", "click.googleanalytics.com",
    "googletagmanager.com", "tagmanager.google.com", "analytics.adobe.io",
    "omtrdc.net", "metrics.adobe.com", "clarity.ms", "adm.hotjar.com",
    "identify.hotjar.com", "insights.hotjar.com", "script.hotjar.com",
    "surveys.hotjar.com", "events.hotjar.io", "static.hotjar.com",
    "vars.hotjar.com", "in.hotjar.com", "cdn.mouseflow.com",
    "o2.mouseflow.com", "gtm.mouseflow.com", "api.mouseflow.com",
    "tools.mouseflow.com", "cdn-test.mouseflow.com",
    "claritybt.freshmarketer.com", "fwtracks.freshmarketer.com",
    "api.luckyorange.com", "realtime.luckyorange.com", "cdn.luckyorange.com",
    "w1.luckyorange.com", "upload.luckyorange.net", "cs.luckyorange.net",
    "settings.luckyorange.net", "stats.wp.com", "cdn.heapanalytics.com",
    "api.mixpanel.com", "api-js.mixpanel.com", "decide.mixpanel.com",
    "api.amplitude.com", "api2.amplitude.com", "cdn.segment.com",
    "api.segment.io", "events.segment.io", "rs.fullstory.com",
    "edge.fullstory.com", "quantserve.com", "quantcast.com",
    "sb.scorecardresearch.com", "b.scorecardresearch.com",
    "app.posthog.com", "eu.posthog.com", "us.i.posthog.com",
    "rudderstack.com", "cdn.rudderlabs.com", "snowplowanalytics.com",
    "tracker.snowplowanalytics.com",

    # Tracking & Fingerprinting
    "fingerprintjs.com", "fpjs.io", "siftscience.com", "cdn.permutive.com",
    "bluekai.com", "onetag-sys.com", "pippio.com", "id5-sync.com",
    "sync.mathtag.com", "pixel.mathtag.com", "crwdcntrl.net", "bidswitch.net",
    "sync-tm.everesttech.net", "prod.uidapi.com", "idsync.rlcdn.com",
    "api.rlcdn.com", "app.appsflyer.com", "appsflyer.com", "app.adjust.com",
    "adjust.com", "api2.branch.io", "bnc.lt", "kochava.com",
    "sdk-api-v1.singular.net", "wzrkt.com",

    # Error Trackers
    "notify.bugsnag.com", "sessions.bugsnag.com", "ingest.sentry.io",
    "o0.ingest.sentry.io", "bam.nr-data.net", "bam-cell.nr-data.net",
    "js-agent.newrelic.com", "browser-intake-datadoghq.com",
    "cdn.lr-ingest.com", "r.lr-ingest.com",

    # Cryptominers & Malvertising / Pop-up networks
    "coinimp.com", "webminepool.com", "minero.cc", "mineralt.io",
    "monerominer.rocks", "popads.net", "popcash.net", "popmyads.com",
    "clickadu.com", "trafficjunky.net", "exoclick.com", "juicyads.com",
    "statdynamic.com",

    # Social Trackers (dedicated ad/tracking hosts)
    "pixel.facebook.com", "an.facebook.com", "tr.facebook.com",
    "sc-static.net", "tr.snapchat.com", "ads.snapchat.com",
    "sc-analytics.appspot.com", "ads.linkedin.com",
    "analytics.pointdrive.linkedin.com", "snap.licdn.com",
    "static.ads-twitter.com", "ads-api.twitter.com", "ads-api.x.com",
    "analytics.twitter.com", "analytics.x.com", "ads.x.com",
    "events.reddit.com", "events.redditmedia.com", "pixel.redditmedia.com",
    "d.reddit.com", "ads-api.tiktok.com", "analytics.tiktok.com",
    "ads-sg.tiktok.com", "analytics-sg.tiktok.com", "business-api.tiktok.com",
    "ads.tiktok.com", "log.byteoversea.com", "mon.byteoversea.com",
    "mcs-va.tiktokv.com", "mon.tiktokv.com", "ads.pinterest.com",
    "ct.pinterest.com", "log.pinterest.com", "analytics.pinterest.com",
    "trk.pinterest.com", "pixel.quora.com", "qevents.quora.com",
    "px.srvcs.tumblr.com", "ads.vk.com", "ad.mail.ru", "top-fwz1.mail.ru",

    # OEM & Device Telemetry
    "advertising.apple.com", "tr.iadsdk.apple.com", "iadsdk.apple.com",
    "metrics.icloud.com", "metrics.apple.com", "metrics.mzstatic.com",
    "api-adservices.apple.com", "books-analytics-events.apple.com",
    "notes-analytics-events.apple.com", "xp.apple.com",
    "iot-eu-logser.realme.com", "iot-logser.realme.com",
    "bdapi-ads.realmemobile.com", "bdapi-in-ads.realmemobile.com",
    "adsfs.oppomobile.com", "adx.ads.oppomobile.com", "ck.ads.oppomobile.com",
    "data.ads.oppomobile.com", "click.oneplus.cn", "open.oneplus.net",
    "metrics.data.hicloud.com", "metrics2.data.hicloud.com", "grs.hicloud.com",
    "logservice.hicloud.com", "logservice1.hicloud.com", "logbak.hicloud.com",
    "ads.huawei.com", "api.ad.xiaomi.com", "data.mistat.xiaomi.com",
    "data.mistat.india.xiaomi.com", "data.mistat.rus.xiaomi.com",
    "sdkconfig.ad.xiaomi.com", "sdkconfig.ad.intl.xiaomi.com",
    "globalapi.ad.xiaomi.com", "tracking.rus.miui.com", "tracking.miui.com",
    "samsungads.com", "smetrics.samsung.com", "nmetrics.samsung.com",
    "samsung-com.112.2o7.net", "analytics-api.samsunghealthcn.com",
    "adlog.vivo.com", "ads-api.vivo.com", "a.lenovo.com",
    "us.info.lgsmartad.com", "us.ibs.lgappstv.com", "ad.lgappstv.com",
    "info.lgsmartad.com", "ngfts.lge.com", "yumenetworks.com",
    "smartclip.net", "smartclip.com", "settings-win.data.microsoft.com",
    "vortex.data.microsoft.com", "vortex-win.data.microsoft.com",
    "watson.telemetry.microsoft.com", "telemetry.microsoft.com",
    "browser.events.data.msn.com", "device-metrics-us.amazon.com",
    "device-metrics-us-2.amazon.com", "mads-eu.amazon.com",
    "logs.roku.com", "ads.roku.com", "amoeba.web.roku.com", "ads.vizio.com",
    "tvinteractive.tv", "tvpixel.com", "firebase-settings.crashlytics.com",

    # Consent Management / Anti-adblock Walls
    "cdn.cookielaw.org", "geolocation.onetrust.com",
    "privacyportal.onetrust.com", "consent.cookiebot.com",
    "consentcdn.cookiebot.com", "cookiebot.com", "consent.trustarc.com",
    "sdk.privacy-center.org", "cdn.privacy-mgmt.com", "app.usercentrics.eu",
    "cmp.usercentrics.eu", "cmp.inmobi.com", "sourcepoint.mgr.consensu.org",
    "cmp.osano.com", "fundingchoicesmessages.google.com",

    # Affiliate Networks
    "www.anrdoezrs.net", "www.dpbolvw.net", "www.tkqlhce.com",
    "click.linksynergy.com", "ad.linksynergy.com", "track.linksynergy.com",
    "d.impactradius-event.com", "www.awin1.com", "zenaps.com", "prf.hn",
    "refersion.com", "t.pepperjamnetwork.com", "s.skimresources.com",
    "t.skimresources.com", "go.skimresources.com",
    "redirector.skimresources.com", "go.redirectingat.com",
    "redirect.viglink.com", "cdn.viglink.com", "api.viglink.com",

    # A/B Testing
    "cdn.optimizely.com", "logx.optimizely.com", "api.optimizely.com",
    "cdn.dynamicyield.com", "st.dynamicyield.com", "events.launchdarkly.com",
    "clientstream.launchdarkly.com",

    # Email Marketing & Lifecycle Tracking
    "track.hubspot.com", "munchkin.marketo.net", "click.mailchimp.com",
    "sdk.iad-01.braze.com", "static.klaviyo.com", "a.klaviyo.com",

    # Video Ads & Media Telemetry
    "dai.google.com", "g.jwpsrv.com", "ssl.p.jwpcdn.com", "prd.jwpltx.com",
    "mssl.fwmrm.net", "bea4.v.fwmrm.net", "2975c.v.fwmrm.net",
    "cd.connatix.com", "capi.connatix.com", "vid.connatix.com",
    "metrics.brightcove.com", "s.innovid.com", "tremorhub.com",
    "adeventtracker.spotify.com", "log2.spotify.com", "crashdump.spotify.com",
    "analytics.spotify.com", "pixel.spotify.com", "pixel-static.spotify.com",
}

# Dual-use hosts scoped strictly to third-party contexts (plus optional excluded initiators)
# so first-party apps and sites keep functioning normally.
SCOPED_THIRD_PARTY_GROUPS = [
    {
        "domains": ["connect.facebook.net", "graph.facebook.com"],
        "excludedInitiatorDomains": [
            "facebook.com", "instagram.com", "messenger.com", "whatsapp.com", "meta.com", "threads.net"
        ],
    },
    {
        "domains": ["graph.instagram.com", "i.instagram.com"],
        "excludedInitiatorDomains": [
            "instagram.com", "facebook.com", "meta.com", "threads.net"
        ],
    },
    {
        "domains": ["s.youtube.com", "redirector.googlevideo.com"],
        "excludedInitiatorDomains": [
            "youtube.com", "youtu.be", "youtube-nocookie.com", "music.youtube.com", "google.com"
        ],
        "skipDomainType": True,  # googlevideo.com != youtube.com eTLD+1
    },
    {
        "domains": ["c.bing.com"],
        "excludedInitiatorDomains": [
            "bing.com", "microsoft.com", "live.com", "outlook.com"
        ],
    },
    {
        "domains": [
            "browser.sentry-cdn.com", "app.getsentry.com",
            "api.bugsnag.com", "app.bugsnag.com",
            "careers.hotjar.com",
            "cloudflareinsights.com",
            "widgets.pinterest.com",
            "widget.intercom.io", "js.driftt.com",
            "list-manage.com", "customer.io",
            "cdn.onesignal.com", "api.onesignal.com",
            "shareasale.com", "partnerstack.com",
        ],
        "excludedInitiatorDomains": [],
    },
]

PATH_RULES = [
    "||vk.com/rtrg",
    "||youtube.com/pagead/",
    "||youtube.com/api/stats/ads",
    "||youtube.com/ptracking",
    "||youtube.com/get_midroll_info",
    "||youtube.com/youtubei/v1/player/ad_break",
    "||google.com/pagead/",
    "||google.co.id/pagead/",
    "||spclient.wg.spotify.com/ads/",
    "||spclient.wg.spotify.com/ad-logic/",
    "||spclient.wg.spotify.com/gabo-receiver-service/",
]

DOMAIN_RE = re.compile(r"^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$")


def is_redundant_subdomain(domain: str, domain_set: set[str]) -> bool:
    parts = domain.split(".")
    for i in range(1, len(parts) - 1):
        parent = ".".join(parts[i:])
        if parent in domain_set:
            return True
    return False


def load_pgl_domains(pgl_path: Path | None) -> set[str]:
    if pgl_path and pgl_path.exists():
        raw = pgl_path.read_text(encoding="utf-8", errors="ignore")
    else:
        with urllib.request.urlopen(PGL_URL, timeout=15) as resp:
            raw = resp.read().decode("utf-8", errors="ignore")
    domains = set()
    for line in raw.splitlines():
        line = line.strip().lower()
        if not line or line.startswith("#"):
            continue
        if DOMAIN_RE.match(line):
            domains.add(line)
    return domains


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pgl", type=Path, default=None, help="Local copy of Peter Lowe's serverlist")
    args = parser.parse_args()

    scoped_all = {d for grp in SCOPED_THIRD_PARTY_GROUPS for d in grp["domains"]}

    # 1. Build full-block subresource domain set
    pgl_domains = load_pgl_domains(args.pgl)
    full_domains = (pgl_domains | EXTRA_BLOCK_DOMAINS) - CORE_FORBIDDEN - scoped_all

    # Sanity-check against core sites
    for d in list(full_domains):
        if d in CORE_FORBIDDEN or not DOMAIN_RE.match(d):
            raise ValueError(f"Unsafe or invalid domain in full_domains: {d}")

    # Remove redundant subdomains whose parent is already blocked in full_domains
    pruned = sorted(d for d in full_domains if not is_redundant_subdomain(d, full_domains))

    # 2. Emit compact MV3 declarativeNetRequest rules
    rules = []
    rule_id = 1
    chunk_size = 500
    for i in range(0, len(pruned), chunk_size):
        chunk = pruned[i : i + chunk_size]
        rules.append({
            "id": rule_id,
            "priority": 1,
            "action": {"type": "block"},
            "condition": {
                "requestDomains": chunk,
                "resourceTypes": SUBRESOURCE_TYPES,
            },
        })
        rule_id += 1

    for grp in SCOPED_THIRD_PARTY_GROUPS:
        cond: dict = {
            "requestDomains": sorted(grp["domains"]),
            "resourceTypes": SUBRESOURCE_TYPES,
        }
        if not grp.get("skipDomainType"):
            cond["domainType"] = "thirdParty"
        if grp["excludedInitiatorDomains"]:
            cond["excludedInitiatorDomains"] = grp["excludedInitiatorDomains"]
        rules.append({
            "id": rule_id,
            "priority": 1,
            "action": {"type": "block"},
            "condition": cond,
        })
        rule_id += 1

    for url_filter in PATH_RULES:
        rules.append({
            "id": rule_id,
            "priority": 1,
            "action": {"type": "block"},
            "condition": {
                "urlFilter": url_filter,
                "resourceTypes": SUBRESOURCE_TYPES,
            },
        })
        rule_id += 1

    # Stub YouTube's ad_status.js probe so player doesn't trigger fallback/anti-adblock ads
    rules.append({
        "id": rule_id,
        "priority": 2,
        "action": {
            "type": "redirect",
            "redirect": {"extensionPath": "/src/stubs/ad_status.js"},
        },
        "condition": {
            "urlFilter": "||static.doubleclick.net/instream/ad_status.js",
            "initiatorDomains": ["youtube.com", "youtube-nocookie.com"],
            "resourceTypes": ["script"],
        },
    })
    rule_id += 1

    OUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    OUT_FILE.write_text(json.dumps(rules, separators=(",", ":")), encoding="utf-8")
    print(f"Generated {OUT_FILE}: {len(rules)} rules covering {len(pruned)} base domains + {len(scoped_all)} scoped + {len(PATH_RULES)} path rules ({OUT_FILE.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
