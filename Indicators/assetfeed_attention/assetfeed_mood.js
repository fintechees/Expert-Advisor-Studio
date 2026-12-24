// Crowd mood: AssetFeed sentiment index of the chart's asset, 0 bearish to 100 bullish
// AssetFeed (https://assetfeed.com?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=Expert-Advisor-Studio) counts how often an asset is talked about and scores how bullish the posts are.
// Needs an AssetFeed API key: https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=Expert-Advisor-Studio
// Guide: assetfeed_attention_guide.txt
//
// Disclaimer: we are not affiliated with Fintechee; AssetFeed data is informational, not investment advice.

registerIndicator("assetfeed_mood", "Crowd mood: AssetFeed sentiment index of the chart's asset, 0 bearish to 100 bullish(v1.01)", function (context) {
  var af = window.assetfeedAttention
  if (typeof af == "undefined") return // Init() has not run
  var times = getDataInput(context, 0)
  var out = getDataOutput(context, "mood")
  var neutral = getDataOutput(context, "neutral")

  var chartHandle = getChartHandleByContext(context)
  var state = af.charts && af.charts[chartHandle + "-mood"]
  var entry = state ? af.entries[state.key] : null
  var values = af.valuesForBars(times, entry ? entry.map : {})

  // The data arrives after the indicator starts, and the numbers of past bars can change when it does,
  // so every tick rewrites all bars. The work is one lookup per bar.
  for (var i = 0; i < values.length; i++) {
    out[i] = values[i]
  }
  for (var j = 0; j < values.length; j++) {
    neutral[j] = 50
  }
},
[{
  name: "apiKey",
  value: "",
  required: true,
  type: PARAMETER_TYPE.STRING,
  range: null
}, {
  name: "assetClass",
  value: "auto",
  required: true,
  type: PARAMETER_TYPE.STRING,
  range: null
}, {
  name: "identifier",
  value: "",
  required: false,
  type: PARAMETER_TYPE.STRING,
  range: null
}, {
  name: "days",
  value: 7,
  required: true,
  type: PARAMETER_TYPE.INTEGER,
  range: [3, 365]
}, {
  name: "refreshHours",
  value: 24,
  required: false,
  type: PARAMETER_TYPE.INTEGER,
  range: [1, 24]
}],
[{
  name: DATA_NAME.TIME,
  index: 0
}],
[{
  name: "mood",
  visible: true,
  renderType: RENDER_TYPE.HISTOGRAM, // a line would draw a day without a number at 0
  color: "orange"
}, {
  name: "neutral",
  visible: true,
  renderType: RENDER_TYPE.DASHARRAY,
  color: "#AAAAAA"
}],
WHERE_TO_RENDER.SEPARATE_WINDOW,
function (context) { // Init()

  // Shared by assetfeed_mentions and assetfeed_mood: one loader, one request per kind, one cache.
  if (typeof window.assetfeedAttention == "undefined") {
    window.assetfeedAttention = {
      apiBase: "https://api.assetfeed.com/api/v2",
      defaultRefreshHours: 24, // the numbers are per day, one request a day is enough
      allowedDays: [3, 7, 14, 30, 90, 180, 365], // the ranges the API has; how far a key reaches depends on the key
      fiat: ["USD", "EUR", "GBP", "JPY", "CHF", "AUD", "NZD", "CAD", "CNY", "CNH", "HKD", "SGD", "SEK", "NOK", "DKK", "PLN", "TRY", "ZAR", "MXN"],
      metals: { XAU: "gold", XAG: "silver", XPT: "platinum", XPD: "palladium" },
      quotes: ["USDT", "USDC", "USD", "BUSD", "FDUSD", "TUSD", "DAI", "EUR", "GBP", "JPY", "BTC", "ETH", "BNB"],
      entries: {},
      // "BTC/USDT", "BTCUSDT" and "BTCUSD" give BTC; "ETH/BTC" gives ETH.
      coinFromSymbol: function (symbolName) {
        var s = String(symbolName || "").trim().toUpperCase()
        if (s == "") return null
        if (s.indexOf("/") >= 0) {
          var base = s.split("/")[0].trim()
          return base == "" ? null : base
        }
        var quotes = this.quotes.slice().sort(function (a, b) { return b.length - a.length })
        for (var i = 0; i < quotes.length; i++) {
          if (s.length > quotes[i].length && s.slice(-quotes[i].length) == quotes[i]) {
            return s.slice(0, s.length - quotes[i].length)
          }
        }
        return s
      },
      // Which asset a symbol stands for when assetClass is "auto" (or forex / commodity and the name is a pair):
      // "EUR/USD" is the forex pair EUR-USD, "XAU/USD" is the commodity gold, anything else is a coin.
      assetFor: function (assetClass, symbolName) {
        var letters = String(symbolName || "").trim().toUpperCase().replace(/[\/_-]/g, "")
        var base = letters.slice(0, 3)
        var quote = letters.slice(3)
        var isPair = letters.length == 6 && this.fiat.indexOf(quote) >= 0
        var auto = assetClass == "auto"
        if ((auto || assetClass == "commodity") && isPair && this.metals[base]) {
          return { assetClass: "commodity", identifier: this.metals[base] }
        }
        if ((auto || assetClass == "forex") && isPair && this.fiat.indexOf(base) >= 0) {
          return { assetClass: "forex", identifier: base + "-" + quote }
        }
        if (auto || assetClass == "crypto") return { assetClass: "crypto", identifier: this.coinFromSymbol(symbolName) }
        return { assetClass: assetClass, identifier: String(symbolName || "").trim() }
      },
      // Hours between two requests, as milliseconds: whole hours from 1 to 24, 24 when the setting is missing or odd.
      refreshFor: function (hours) {
        var h = Math.round(Number(hours))
        if (!isFinite(h) || h < 1 || h > 24) h = this.defaultRefreshHours
        return h * 60 * 60 * 1000
      },
      // The smallest range of the API that covers what was asked for.
      windowFor: function (days) {
        var d = Number(days)
        for (var i = 0; i < this.allowedDays.length; i++) {
          if (d <= this.allowedDays[i]) return this.allowedDays[i]
        }
        return this.allowedDays[this.allowedDays.length - 1]
      },
      // 1735689600 (seconds) -> "2025-01-01", the UTC day AssetFeed counts in.
      dayOf: function (seconds) {
        return new Date(seconds * 1000).toISOString().slice(0, 10)
      },
      // [{date, value}] -> {"2026-12-08": 12, ...}; a day without a number stays out of the map.
      toDayMap: function (series) {
        var map = {}
        for (var i = 0; i < series.length; i++) {
          var v = series[i].value
          if (typeof v == "number" && isFinite(v)) map[series[i].date] = v
        }
        return map
      },
      // One value per bar. A bar whose day has no number (before the loaded days, after the newest one, or a day
      // with too few posts for a mood) stays null, so nothing is drawn there. 0 means AssetFeed counted 0.
      valuesForBars: function (times, dayMap) {
        var out = []
        for (var i = 0; i < times.length; i++) {
          var day = this.dayOf(times[i])
          out.push(Object.prototype.hasOwnProperty.call(dayMap, day) ? dayMap[day] : null)
        }
        return out
      },
      key: function (assetClass, identifier, kind, days) {
        return assetClass + ":" + identifier.toUpperCase() + ":" + kind + ":" + days
      },
      request: function (assetClass, identifier, kind, days, apiKey) {
        var query = "class=" + encodeURIComponent(assetClass) + "&identifier=" + encodeURIComponent(identifier) +
          "&kind=" + encodeURIComponent(kind) + "&days=" + encodeURIComponent(days)
        return {
          url: this.apiBase.replace(/\/$/, "") + "/get_chart_data?" + query,
          headers: { "Authorization": "Bearer " + apiKey, "Accept": "application/json" }
        }
      },
      // The answer is kept in the browser, so a reload or a new chart does not ask again. The API key is not stored.
      readCache: function (key) {
        try {
          return JSON.parse(window.localStorage.getItem("assetfeed:" + key))
        } catch (e) {
          return null
        }
      },
      writeCache: function (key, value) {
        try {
          window.localStorage.setItem("assetfeed:" + key, JSON.stringify(value))
        } catch (e) {} // no storage: the copy in memory is still used
      },
      // Shows a problem on the screen, so an empty window is never left unexplained. The two indicators usually
      // hit the same problem at the same moment: one popup is enough then.
      told: {},
      tell: function (message) {
        console.warn("[AssetFeed] " + message)
        if (Date.now() - (this.told[message] || 0) < 10 * 1000) return
        this.told[message] = Date.now()
        if (typeof popupWarningMessage == "function") popupWarningMessage(message)
      },
      // What to say when AssetFeed refuses a request.
      refusal: function (status, body, assetClass, identifier, days) {
        var error = (body && body.error) || {}
        if (status == 401) return "AssetFeed: the API key was not accepted, check the apiKey setting."
        if (status == 403 && error.code == "tier_restricted") {
          return "AssetFeed: this key does not include " + days + " days, set days to 7 or another shorter range."
        }
        if (status == 403) return "AssetFeed: this account cannot use the API right now, check it on assetfeed.com."
        if (status == 429 && (error.code == "rate_limited" || error.code == "too_many_invalid_keys")) {
          return "AssetFeed: too many requests just now, try again later."
        }
        if (status == 429) {
          var until = error.resets_at ? " Try again after " + String(error.resets_at).slice(0, 10) + ", or use another key." : " Try again later, or use another key."
          return "AssetFeed: this key has no requests left for now." + until
        }
        if (status == 422 || status == 404) {
          return "AssetFeed: no mention data for " + assetClass + " " + identifier + ", check the assetClass and identifier settings."
        }
        return "AssetFeed: the request failed with status " + status + ", try again later."
      },
      // An answer without a single number draws nothing, so say why.
      tellIfEmpty: function (map, identifier, kind) {
        for (var day in map) return
        this.tell(kind == "index"
          ? "AssetFeed: too few posts about " + identifier + " in these days to show a mood."
          : "AssetFeed: no numbers for " + identifier + " in these days.")
      },
      // Loads one series into entries[key]; entries[key].map is read by the indicator on its next tick.
      load: function (assetClass, identifier, kind, days, apiKey, maxAgeMs) {
        var self = this
        var key = this.key(assetClass, identifier, kind, days)
        var entry = this.entries[key]
        if (!entry) {
          var saved = this.readCache(key)
          entry = this.entries[key] = saved && saved.map
            ? { map: saved.map, at: saved.at, status: "ok", message: "" }
            : { map: {}, at: 0, status: "new", message: "" }
        }
        if (entry.pending) return entry.pending
        var age = Date.now() - entry.at
        // The five minutes of slack let the refresh timer through.
        if (entry.status == "ok" && age < maxAgeMs - 5 * 60 * 1000) {
          this.tellIfEmpty(entry.map, identifier, kind)
          return Promise.resolve()
        }
        // After an error, wait an hour before trying the same key again.
        if (entry.status == "error" && entry.apiKey == apiKey && age < 60 * 60 * 1000) {
          this.tell(entry.message)
          return Promise.resolve()
        }
        var req = this.request(assetClass, identifier, kind, days, apiKey)

        var done = function (status, message) {
          entry.status = status
          entry.message = message
          entry.apiKey = apiKey
          entry.at = Date.now()
          entry.pending = null
          if (status == "error") self.tell(message)
        }

        entry.pending = fetch(req.url, { method: "GET", headers: req.headers }).then(function (res) {
          return res.json().catch(function () { return null }).then(function (body) {
            if (!res.ok) {
              done("error", self.refusal(res.status, body, assetClass, identifier, days))
            } else if (!body || body.success === false || !body.data || !body.data.series) {
              done("error", "AssetFeed: the answer could not be read, try again later.")
            } else {
              entry.map = self.toDayMap(body.data.series)
              done("ok", "")
              self.writeCache(key, { at: entry.at, map: entry.map })
              self.tellIfEmpty(entry.map, identifier, kind)
            }
          })
        }).catch(function (e) {
          done("error", "AssetFeed: could not connect (" + (e && e.message ? e.message : e) + "), check the connection.")
        })
        return entry.pending
      }
    }
  }

  var af = window.assetfeedAttention
  var chartHandle = getChartHandleByContext(context)
  var apiKey = String(getIndiParameter(context, "apiKey") || "").trim()
  var assetClass = String(getIndiParameter(context, "assetClass") || "auto").trim().toLowerCase()
  var typed = String(getIndiParameter(context, "identifier") || "").trim()
  var symbol = typed != "" ? typed : getChartSymbolNameByContext(context)
  var asset = af.assetFor(assetClass, symbol)
  // A typed identifier is used as written unless it is a forex or metal pair.
  if (typed != "" && asset.assetClass == "crypto") asset.identifier = typed
  assetClass = asset.assetClass
  var identifier = asset.identifier
  var days = af.windowFor(getIndiParameter(context, "days"))
  var refreshMs = af.refreshFor(getIndiParameter(context, "refreshHours"))

  af.charts = af.charts || {}
  af.timers = af.timers || {}
  var slot = chartHandle + "-mood"

  // Init can run again for the same chart; stop the old timer first so the requests never pile up.
  if (af.timers[slot]) {
    clearInterval(af.timers[slot])
    delete af.timers[slot]
  }

  if (apiKey == "") {
    af.tell("AssetFeed: enter your API key in the apiKey setting (how to get one: https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=Expert-Advisor-Studio).")
    return
  }
  if (!identifier) {
    af.tell("AssetFeed: could not tell the asset from the chart symbol, type it in the identifier setting.")
    return
  }

  af.charts[slot] = { key: af.key(assetClass, identifier, "index", days) }
  af.load(assetClass, identifier, "index", days, apiKey, refreshMs)
  af.timers[slot] = setInterval(function () {
    af.load(assetClass, identifier, "index", days, apiKey, refreshMs)
  }, refreshMs)
},
function (context) { // Deinit()
  var af = window.assetfeedAttention
  var slot = getChartHandleByContext(context) + "-mood"
  if (af && af.timers && af.timers[slot]) {
    clearInterval(af.timers[slot])
    delete af.timers[slot]
  }
  if (af && af.charts) delete af.charts[slot]
})
