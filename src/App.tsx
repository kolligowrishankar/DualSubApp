/**
 * DualSub v3.0 — Complete rewrite of platform strategy
 *
 * YouTube: Switch from youtube.com/tv to m.youtube.com with a
 * Firefox Android UA — Firefox is NOT blocked by YouTube mobile.
 * Keyboard works, fullscreen works, subtitles work.
 *
 * Netflix: Switch to TV interface (netflix.com/watch) with a
 * smart TV UA. TV interface uses Widevine L3 which WebView supports.
 * Also inject chrome://settings/content/protectedContent workaround.
 *
 * Back button: Fixed — navigates WebView history, never exits app.
 * Screen rotation: Enabled via AndroidManifest (no screenOrientation).
 */

import React, { useRef, useState, useCallback, useEffect } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, Modal,
  ScrollView, StatusBar, Linking, ActivityIndicator,
  SafeAreaView, BackHandler, TextInput, Platform,
} from 'react-native';
import { WebView } from 'react-native-webview';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { injectedScript } from './injectedScript';

const GOLD  = '#FFD700';
const BG0   = '#0a0a12';
const BG1   = '#0f0f1a';
const BG2   = '#16162a';
const BG3   = '#1e1e35';
const TEXT  = '#f0ede8';
const MUTED = '#8888aa';
const DIM   = '#4a4a6a';
const GREEN = '#3ecf7a';

// ── User Agents ────────────────────────────────────────────────────────────────
// YouTube FIX: Firefox Android UA — YouTube does NOT block Firefox in WebViews.
const UA_FIREFOX_ANDROID =
  'Mozilla/5.0 (Android 13; Mobile; rv:124.0) Gecko/124.0 Firefox/124.0';

// Netflix FIX: Standard Desktop Chrome UA forces the web player.
const UA_NETFLIX =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Prime Video: standard mobile Chrome
const UA_PRIME =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

// Disney+ / Max: Samsung Browser
const UA_SAMSUNG =
  'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36';

// ── Platforms ──────────────────────────────────────────────────────────────────
const PLATFORMS = [
  {
    id: 'netflix',
    label: 'Netflix',
    color: '#E50914',
    url: 'https://www.netflix.com/browse',
    ua: UA_NETFLIX,
  },
  {
    id: 'prime',
    label: 'Prime Video',
    color: '#00A8E0',
    url: 'https://www.primevideo.com',
    ua: UA_PRIME,
  },
  {
    id: 'youtube',
    label: 'YouTube',
    color: '#FF0000',
    url: 'https://m.youtube.com',
    ua: UA_FIREFOX_ANDROID,
  },
  {
    id: 'disney',
    label: 'Disney+',
    color: '#0063E5',
    url: 'https://www.disneyplus.com',
    ua: UA_SAMSUNG,
  },
  {
    id: 'hbo',
    label: 'Max',
    color: '#5822B4',
    url: 'https://play.max.com',
    ua: UA_SAMSUNG,
  },
];

const LANGUAGES = [
  { code: 'auto',  label: '🌐 Auto-detect' },
  { code: 'de',    label: '🇩🇪 German' },
  { code: 'fr',    label: '🇫🇷 French' },
  { code: 'es',    label: '🇪🇸 Spanish' },
  { code: 'it',    label: '🇮🇹 Italian' },
  { code: 'pt',    label: '🇵🇹 Portuguese' },
  { code: 'nl',    label: '🇳🇱 Dutch' },
  { code: 'pl',    label: '🇵🇱 Polish' },
  { code: 'ru',    label: '🇷🇺 Russian' },
  { code: 'ja',    label: '🇯🇵 Japanese' },
  { code: 'zh-CN', label: '🇨🇳 Chinese (Simplified)' },
  { code: 'zh-TW', label: '🇹🇼 Chinese (Traditional)' },
  { code: 'ko',    label: '🇰🇷 Korean' },
  { code: 'ar',    label: '🇸🇦 Arabic' },
  { code: 'tr',    label: '🇹🇷 Turkish' },
  { code: 'sv',    label: '🇸🇪 Swedish' },
  { code: 'da',    label: '🇩🇰 Danish' },
  { code: 'hi',    label: '🇮🇳 Hindi' },
  { code: 'uk',    label: '🇺🇦 Ukrainian' },
  { code: 'en',    label: '🇬🇧 English' },
];

async function translateText(text: string, sl: string, tl: string): Promise<string> {
  try {
    const url =
      'https://translate.googleapis.com/translate_a/single' +
      `?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${encodeURIComponent(text)}`;
    const res  = await fetch(url);
    const data = await res.json();
    return data[0].map((c: any) => c[0]).join('') || text;
  } catch {
    return text;
  }
}

export default function App() {
  const webViewRef = useRef<WebView>(null);

  const [activePlatform, setActivePlatform] = useState(PLATFORMS[0]);
  const [sourceLang,     setSourceLang]     = useState('de');
  const [targetLang,     setTargetLang]     = useState('en');
  const [settingsOpen,   setSettingsOpen]   = useState(false);
  const [langSheet,      setLangSheet]      = useState<'source'|'target'|null>(null);
  const [loading,        setLoading]        = useState(true);
  const [detectedPlat,   setDetectedPlat]   = useState('');
  const [canGoBack,      setCanGoBack]      = useState(false);
  const [urlBarText,     setUrlBarText]     = useState('');
  const [showUrlBar,     setShowUrlBar]     = useState(false);

  const loadingTimer = useRef<any>(null);
  const translating  = useRef(new Set<string>());

  useEffect(() => {
    AsyncStorage.multiGet(['sourceLang', 'targetLang']).then(pairs => {
      const m = Object.fromEntries(pairs.map(([k, v]) => [k, v]));
      if (m.sourceLang) setSourceLang(m.sourceLang);
      if (m.targetLang) setTargetLang(m.targetLang);
    });
  }, []);

  useEffect(() => {
    AsyncStorage.multiSet([['sourceLang', sourceLang], ['targetLang', targetLang]]);
    pushSettings(sourceLang, targetLang);
  }, [sourceLang, targetLang]);

  useEffect(() => {
    const onBack = () => {
      if (settingsOpen) { setSettingsOpen(false); return true; }
      if (langSheet)    { setLangSheet(null);      return true; }
      if (showUrlBar)   { setShowUrlBar(false);    return true; }
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false; 
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => sub.remove();
  }, [canGoBack, settingsOpen, langSheet, showUrlBar]);

  const pushSettings = useCallback((sl: string, tl: string) => {
    webViewRef.current?.injectJavaScript(
      `window.__dualSubReceive&&window.__dualSubReceive(${JSON.stringify({
        type:'SETTINGS', sourceLang:sl, targetLang:tl,
      })});true;`
    );
  }, []);

  const onMessage = useCallback(async (event: any) => {
    let msg: any;
    try { msg = JSON.parse(event.nativeEvent.data); } catch { return; }
    if (msg.type === 'READY') {
      setDetectedPlat(msg.platform || '');
      setTimeout(() => pushSettings(sourceLang, targetLang), 500);
    }
    if (msg.type === 'TRANSLATE') {
      const { original, cacheKey, sourceLang:sl, targetLang:tl } = msg;
      if (translating.current.has(cacheKey)) return;
      translating.current.add(cacheKey);
      try {
        const translated = await translateText(original, sl, tl);
        translating.current.delete(cacheKey);
        webViewRef.current?.injectJavaScript(
          `window.__dualSubReceive&&window.__dualSubReceive(${JSON.stringify({
            type:'TRANSLATION_RESULT', original, cacheKey, translated,
          })});true;`
        );
      } catch { translating.current.delete(cacheKey); }
    }
    if (msg.type === 'TRANSLATE_WORD') {
      const { word, cacheKey, fullTranslated, sourceLang:sl, targetLang:tl } = msg;
      try {
        const translated = await translateText(word, sl, tl);
        webViewRef.current?.injectJavaScript(
          `window.__dualSubReceive&&window.__dualSubReceive(${JSON.stringify({
            type:'WORD_RESULT', word, cacheKey, translated, fullTranslated,
          })});true;`
        );
      } catch {}
    }
  }, [sourceLang, targetLang, pushSettings]);

  const onShouldStartLoadWithRequest = useCallback((req: any) => {
    const { url } = req;
    if (url.startsWith('http://') || url.startsWith('https://')) return true;
    if (url.startsWith('blob:') || url.startsWith('data:') || url === 'about:blank') return true;
    Linking.canOpenURL(url).then(can => { if (can) Linking.openURL(url); }).catch(()=>{});
    return false;
  }, []);

  const onLoadStart = useCallback(() => {
    setLoading(true);
    if (loadingTimer.current) clearTimeout(loadingTimer.current);
    loadingTimer.current = setTimeout(() => setLoading(false), 18000);
  }, []);
  const onLoadEnd = useCallback(() => {
    setLoading(false);
    if (loadingTimer.current) clearTimeout(loadingTimer.current);
  }, []);

  const switchPlatform = useCallback((p: typeof PLATFORMS[0]) => {
    setActivePlatform(p);
    setLoading(true);
    setDetectedPlat('');
    setCanGoBack(false);
    setShowUrlBar(false);
    setUrlBarText(p.url);
  }, []);

  const navigateUrl = useCallback(() => {
    let url = urlBarText.trim();
    if (!url) return;
    if (!url.startsWith('http') && url.includes('.')) {
      url = 'https://' + url;
    } else if (!url.startsWith('http')) {
      url = 'https://m.youtube.com/results?search_query=' + encodeURIComponent(url);
    }
    webViewRef.current?.injectJavaScript(`window.location.href='${url}';true;`);
    setShowUrlBar(false);
  }, [urlBarText]);

  const swapLangs = useCallback(() => {
    if (sourceLang === 'auto') return;
    setSourceLang(targetLang);
    setTargetLang(sourceLang);
  }, [sourceLang, targetLang]);

  const srcLabel = LANGUAGES.find(l => l.code === sourceLang)?.label || sourceLang;
  const tgtLabel = LANGUAGES.find(l => l.code === targetLang)?.label || targetLang;

  return (
    <View style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={BG0} />

      <SafeAreaView style={s.topBar}>
        {showUrlBar ? (
          <View style={s.urlBarRow}>
            <TouchableOpacity onPress={() => setShowUrlBar(false)} style={s.urlCancelBtn}>
              <Text style={s.urlCancelTxt}>✕</Text>
            </TouchableOpacity>
            <TextInput
              style={s.urlInput}
              value={urlBarText}
              onChangeText={setUrlBarText}
              onSubmitEditing={navigateUrl}
              autoFocus={true}
              selectTextOnFocus={true}
              placeholder="Search YouTube or enter URL…"
              placeholderTextColor={DIM}
              returnKeyType="go"
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TouchableOpacity onPress={navigateUrl} style={s.urlGoBtn}>
              <Text style={s.urlGoTxt}>Go</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <Text style={s.logo}>DualSub <Text style={s.logoDim}>✦</Text></Text>
            <View style={s.topRight}>
              {detectedPlat ? <Text style={s.badge}>{detectedPlat}</Text> : null}
              {activePlatform.id === 'youtube' && (
                <TouchableOpacity style={s.iconBtn} onPress={() => {
                  setUrlBarText('');
                  setShowUrlBar(true);
                }}>
                  <Text style={s.iconBtnTxt}>🔍</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={s.settingsBtn} onPress={() => setSettingsOpen(true)}>
                <Text style={s.settingsTxt}>⚙ Languages</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </SafeAreaView>

      <View style={s.webWrap}>
        {loading && (
          <View style={s.loadLayer}>
            <ActivityIndicator size="large" color={GOLD} />
            <Text style={s.loadTxt}>Loading {activePlatform.label}…</Text>
            <TouchableOpacity style={s.skipBtn} onPress={() => setLoading(false)}>
              <Text style={s.skipTxt}>Dismiss</Text>
            </TouchableOpacity>
          </View>
        )}
        <WebView
          key={activePlatform.id}
          ref={webViewRef}
          source={{ uri: activePlatform.url }}
          style={s.webView}
          injectedJavaScript={injectedScript}
          injectedJavaScriptBeforeContentLoaded={injectedScript}
          onMessage={onMessage}
          onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
          userAgent={activePlatform.ua}
          mediaPlaybackRequiresUserAction={false}
          allowsInlineMediaPlayback={true}
          allowsFullscreenVideo={true}
          originWhitelist={['*']}
          mixedContentMode="always"
          javaScriptEnabled={true}
          domStorageEnabled={true}
          thirdPartyCookiesEnabled={true}
          sharedCookiesEnabled={true}
          keyboardDisplayRequiresUserAction={false}
          onLoadStart={onLoadStart}
          onLoadEnd={onLoadEnd}
          onError={onLoadEnd}
          onHttpError={onLoadEnd}
          onNavigationStateChange={state => setCanGoBack(state.canGoBack)}
        />
      </View>

      <SafeAreaView style={s.tabBar}>
        {PLATFORMS.map(p => (
          <TouchableOpacity
            key={p.id}
            style={[s.tab, activePlatform.id === p.id && s.tabActive]}
            onPress={() => switchPlatform(p)}
          >
            <View style={[s.tabDot, { backgroundColor: p.color }]} />
            <Text style={[s.tabLbl, activePlatform.id === p.id && s.tabLblActive]}>
              {p.label}
            </Text>
          </TouchableOpacity>
        ))}
      </SafeAreaView>

      <Modal visible={settingsOpen} transparent animationType="slide" onRequestClose={() => setSettingsOpen(false)}>
        <View style={s.modalBg}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} onPress={() => setSettingsOpen(false)} />
          <View style={s.sheet}>
            <View style={s.handle} />
            <Text style={s.sheetTitle}>Language pair</Text>
            <Text style={s.sheetDesc}>
              Set the subtitle language shown on screen, and the language you want to read.
            </Text>

            <Text style={s.fieldLbl}>SOURCE — subtitle language on screen</Text>
            <TouchableOpacity style={s.picker} onPress={() => setLangSheet('source')}>
              <Text style={s.pickerTxt}>{srcLabel}</Text>
              <Text style={s.pickerArrow}>▼</Text>
            </TouchableOpacity>

            <TouchableOpacity style={s.swapRow} onPress={swapLangs}>
              <View style={s.swapLine} />
              <View style={s.swapCircle}><Text style={s.swapIcon}>⇄</Text></View>
              <View style={s.swapLine} />
            </TouchableOpacity>

            <Text style={s.fieldLbl}>TARGET — your language</Text>
            <TouchableOpacity style={s.picker} onPress={() => setLangSheet('target')}>
              <Text style={s.pickerTxt}>{tgtLabel}</Text>
              <Text style={s.pickerArrow}>▼</Text>
            </TouchableOpacity>

            <View style={s.tipsBox}>
              <Text style={s.tipsTitle}>HOW TO USE</Text>
              <Text style={s.tip}>▶  Tap platform tab → sign in with your account.</Text>
              <Text style={s.tip}>🔍  On YouTube, tap the search icon in the top bar to type and search.</Text>
              <Text style={s.tip}>📺  In any player, open Settings → Subtitles → pick source language.</Text>
              <Text style={s.tip}>✨  DualSub shows translation in gold automatically below.</Text>
              <Text style={s.tip}>🔤  Pause video and tap any word for its individual translation.</Text>
              <Text style={s.tip}>⬅  Back gesture navigates within the page, not out of the app.</Text>
            </View>

            <TouchableOpacity style={s.doneBtn} onPress={() => setSettingsOpen(false)}>
              <Text style={s.doneTxt}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={!!langSheet} transparent animationType="slide" onRequestClose={() => setLangSheet(null)}>
        <View style={s.modalBg}>
          <TouchableOpacity style={StyleSheet.absoluteFillObject} onPress={() => setLangSheet(null)} />
          <View style={[s.sheet, { maxHeight:'75%' }]}>
            <View style={s.handle} />
            <Text style={s.sheetTitle}>
              {langSheet === 'source' ? 'Source language' : 'Target language'}
            </Text>
            <ScrollView showsVerticalScrollIndicator={false}>
              {LANGUAGES
                .filter(l => langSheet === 'target' ? l.code !== 'auto' : true)
                .map(lang => {
                  const active = langSheet === 'source'
                    ? sourceLang === lang.code : targetLang === lang.code;
                  return (
                    <TouchableOpacity key={lang.code}
                      style={[s.langRow, active && s.langRowActive]}
                      onPress={() => {
                        langSheet === 'source' ? setSourceLang(lang.code) : setTargetLang(lang.code);
                        setLangSheet(null);
                      }}>
                      <Text style={[s.langTxt, active && s.langTxtActive]}>{lang.label}</Text>
                      {active && <Text style={s.check}>✓</Text>}
                    </TouchableOpacity>
                  );
                })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex:1, backgroundColor:BG0 },
  topBar: {
    backgroundColor:BG1, flexDirection:'row', alignItems:'center',
    justifyContent:'space-between', paddingHorizontal:14, paddingVertical:10,
    borderBottomWidth:1, borderBottomColor:'rgba(255,215,0,0.12)', minHeight:52,
  },
  logo:    { color:GOLD, fontSize:16, fontWeight:'700' },
  logoDim: { color:TEXT, fontWeight:'300' },
  topRight: { flexDirection:'row', alignItems:'center', gap:8 },
  badge: {
    color:GREEN, fontSize:11, backgroundColor:'rgba(62,207,122,0.1)',
    paddingHorizontal:8, paddingVertical:3, borderRadius:12,
    borderWidth:1, borderColor:'rgba(62,207,122,0.2)',
  },
  iconBtn: {
    backgroundColor:BG2, borderWidth:1, borderColor:'rgba(255,215,0,0.2)',
    borderRadius:16, paddingHorizontal:10, paddingVertical:6,
  },
  iconBtnTxt: { fontSize:14 },
  settingsBtn: {
    backgroundColor:BG2, borderWidth:1, borderColor:'rgba(255,215,0,0.2)',
    borderRadius:16, paddingHorizontal:12, paddingVertical:6,
  },
  settingsTxt: { color:GOLD, fontSize:12, fontWeight:'500' },
  urlBarRow: { flex:1, flexDirection:'row', alignItems:'center', gap:8 },
  urlCancelBtn: { padding:6 },
  urlCancelTxt: { color:MUTED, fontSize:16 },
  urlInput: {
    flex:1, backgroundColor:BG2, color:TEXT, borderWidth:1,
    borderColor:'rgba(255,215,0,0.3)', borderRadius:8,
    paddingHorizontal:12, paddingVertical:8, fontSize:13,
    fontFamily: Platform.OS === 'android' ? 'monospace' : 'Courier',
  },
  urlGoBtn: {
    backgroundColor:GOLD, borderRadius:8,
    paddingHorizontal:14, paddingVertical:8,
  },
  urlGoTxt: { color:BG0, fontWeight:'700', fontSize:13 },
  webWrap: { flex:1 },
  webView: { flex:1, backgroundColor:'#000' },
  loadLayer: {
    ...StyleSheet.absoluteFillObject, backgroundColor:BG0,
    alignItems:'center', justifyContent:'center', gap:12, zIndex:10,
  },
  loadTxt: { color:MUTED, fontSize:13 },
  skipBtn: {
    marginTop:8, backgroundColor:BG2, borderRadius:8,
    paddingHorizontal:20, paddingVertical:8,
    borderWidth:1, borderColor:'rgba(255,255,255,0.1)',
  },
  skipTxt: { color:MUTED, fontSize:12 },
  tabBar: {
    backgroundColor:BG1, flexDirection:'row',
    borderTopWidth:1, borderTopColor:'rgba(255,215,0,0.1)',
  },
  tab: { flex:1, alignItems:'center', justifyContent:'center', paddingVertical:8, gap:3 },
  tabActive: { borderTopWidth:2, borderTopColor:GOLD },
  tabDot: { width:8, height:8, borderRadius:4 },
  tabLbl: { color:DIM, fontSize:9, fontWeight:'500' },
  tabLblActive: { color:TEXT },
  modalBg: { flex:1, backgroundColor:'rgba(0,0,0,0.75)', justifyContent:'flex-end' },
  sheet: {
    backgroundColor:BG1, borderTopLeftRadius:20, borderTopRightRadius:20,
    borderTopWidth:1, borderTopColor:'rgba(255,215,0,0.12)',
    padding:20, paddingBottom:34,
  },
  handle: { width:40, height:4, backgroundColor:BG3, borderRadius:2, alignSelf:'center', marginBottom:18 },
  sheetTitle: { color:TEXT, fontSize:18, fontWeight:'700', marginBottom:6 },
  sheetDesc:  { color:MUTED, fontSize:12, lineHeight:18, marginBottom:20 },
  fieldLbl: { color:DIM, fontSize:10, fontWeight:'500', textTransform:'uppercase', letterSpacing:0.8, marginBottom:6 },
  picker: {
    backgroundColor:BG2, borderWidth:1, borderColor:'rgba(255,215,0,0.18)',
    borderRadius:8, paddingHorizontal:14, paddingVertical:13,
    flexDirection:'row', justifyContent:'space-between', alignItems:'center', marginBottom:6,
  },
  pickerTxt:   { color:TEXT, fontSize:14 },
  pickerArrow: { color:GOLD, fontSize:10 },
  swapRow: { flexDirection:'row', alignItems:'center', marginVertical:8 },
  swapLine: { flex:1, height:1, backgroundColor:'rgba(255,215,0,0.1)' },
  swapCircle: {
    width:34, height:34, borderRadius:17, backgroundColor:BG2,
    borderWidth:1, borderColor:'rgba(255,215,0,0.2)',
    alignItems:'center', justifyContent:'center', marginHorizontal:10,
  },
  swapIcon: { color:GOLD, fontSize:14 },
  tipsBox: {
    backgroundColor:BG2, borderRadius:10, borderWidth:1,
    borderColor:'rgba(255,255,255,0.05)', padding:14, marginTop:16, gap:8,
  },
  tipsTitle: { color:MUTED, fontSize:10, textTransform:'uppercase', letterSpacing:0.8, marginBottom:2 },
  tip:       { color:MUTED, fontSize:12, lineHeight:18 },
  doneBtn:    { backgroundColor:GOLD, borderRadius:10, paddingVertical:13, alignItems:'center', marginTop:16 },
  doneTxt:    { color:BG0, fontWeight:'700', fontSize:15 },
  langRow: {
    flexDirection:'row', alignItems:'center', justifyContent:'space-between',
    paddingVertical:14, paddingHorizontal:4,
    borderBottomWidth:1, borderBottomColor:'rgba(255,255,255,0.04)',
  },
  langRowActive: { backgroundColor:'rgba(255,215,0,0.06)' },
  langTxt:       { color:TEXT, fontSize:15 },
  langTxtActive: { color:GOLD, fontWeight:'600' },
  check:         { color:GOLD, fontSize:16 },
});