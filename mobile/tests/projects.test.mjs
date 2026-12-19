import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { DOMParser } from '@xmldom/xmldom'
import plist from 'plist'
import xcode from 'xcode'

const path = (name) => resolve(import.meta.dirname, '..', name)
const file = (name) => readFileSync(path(name))
const source = (name) => file(name).toString()
const json = (name) => JSON.parse(source(name))
const conf = json('capacitor.config.json')
const pkg = json('package.json')
const android = 'android/app/src/main/'
const iOS = 'ios/App/App/'
function xml(name) {
  return new DOMParser({
    onError(level, message) {
      if (level !== 'warning') throw Error(message)
    },
  }).parseFromString(source(name), 'application/xml')
}
function png(filename, width, height, channels) {
  const bytes = file(filename)
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.equal(bytes.readUInt32BE(16), width)
  assert.equal(bytes.readUInt32BE(20), height)
  assert.equal(bytes[24], 8)
  assert.equal(bytes[25], channels === 'rgba' ? 6 : 2)
  return bytes.length
}

test('native projects use a single pinned SDK and only the packaged editor host', () => {
  const version = pkg.devDependencies['@capacitor/cli']
  assert.match(version, /^9\.\d+\.\d+$/)
  for (const lib of ['core', 'ios', 'android'])
    assert.equal(pkg.dependencies['@capacitor/' + lib], version)
  assert.equal(pkg.version, json('../package.json').version)
  assert.equal(conf.appId, 'io.github.jnathan34.folio')
  assert.equal(conf.webDir, 'dist')
  assert.equal(conf.loggingBehavior, 'none')
  assert.equal(conf.server.hostname, 'notive.localhost')
  assert.equal(conf.server.url, undefined)
  assert.equal(conf.server.androidScheme, 'https')
  assert.equal(conf.server.iosScheme, 'capacitor')
  assert.equal(conf.server.cleartext, false)
  assert.deepEqual(conf.server.allowNavigation, [])
  assert.equal(conf.android.allowMixedContent, false)
  for (const platform of ['android', 'ios'])
    assert.equal(conf[platform].webContentsDebuggingEnabled, false)
  for (const plugin of ['CapacitorCookies', 'CapacitorHttp'])
    assert.equal(conf.plugins[plugin].disabled, true)
})

test('Android system bar backgrounds follow the light and dark editor canvases', () => {
  const colors = Array.from(xml(android + 'res/values/styles.xml').getElementsByTagName('color'))
  const css = source('../apps/web/base.css')
  for (const mode of ['light', 'dark']) {
    const selector = mode === 'light' ? ':root {' : ":root[data-theme='dark'] {"
    const rule = css.split(selector)[1].split('}')[0]
    const native = colors.find((element) => element.getAttribute('name') === 'editor_' + mode)
    assert.equal(
      native.textContent.toLowerCase(),
      rule.match(/--bg:\s*(#[a-f0-9]{6})/i)[1].toLowerCase(),
    )
  }
})

test('Android source grants only network use and observation, with no backup or URL receivers', () => {
  const manifest = xml(android + 'AndroidManifest.xml')
  const names = (selector) =>
    Array.from(manifest.getElementsByTagName(selector), (e) => e.getAttribute('android:name'))
  assert.deepEqual(names('uses-permission'), [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
  ])
  assert.deepEqual(names('activity'), ['.MainActivity'])
  assert.deepEqual(names('action'), ['android.intent.action.MAIN'])
  assert.deepEqual(names('category'), ['android.intent.category.LAUNCHER'])
  for (const key of ['data', 'provider', 'receiver', 'service']) assert.deepEqual(names(key), [])
  const app = manifest.getElementsByTagName('application')[0]
  for (const key of ['allowBackup', 'fullBackupContent', 'usesCleartextTraffic'])
    assert.equal(app.getAttribute('android:' + key), 'false')
  assert.equal(app.getAttribute('android:dataExtractionRules'), '@xml/extraction_rules')
  const rules = xml(android + 'res/xml/extraction_rules.xml')
  for (const mode of ['cloud-backup', 'device-transfer']) {
    const exclusions = rules.getElementsByTagName(mode)[0].getElementsByTagName('exclude')
    assert.deepEqual(
      Array.from(exclusions, (e) => [e.getAttribute('domain'), e.getAttribute('path')]),
      ['root', 'file', 'database', 'sharedpref', 'external'].map((name) => [name, '.']),
    )
  }
  const gradle = source('android/app/build.gradle')
  assert(gradle.includes('applicationId "' + conf.appId + '"'))
  assert(gradle.includes('applicationIdSuffix = ".review"'))
  assert(gradle.includes('versionName "' + pkg.version + '"'))
  assert.equal(
    createHash('sha256').update(file('android/gradle/wrapper/gradle-wrapper.jar')).digest('hex'),
    '3b8a25775a69158b5ad2b1d17a80a88dc7b40a352a73eb27d06c612a7ce68e98',
  )
})

test('Only private APK builds can stage packages and request Android installation', () => {
  const debug = xml('android/app/src/debug/AndroidManifest.xml')
  const permission = debug.getElementsByTagName('uses-permission')
  assert.equal(permission.length, 1)
  assert.equal(
    permission[0].getAttribute('android:name'),
    'android.permission.REQUEST_INSTALL_PACKAGES',
  )
  const [provider] = Array.from(debug.getElementsByTagName('provider'))
  assert.equal(provider.getAttribute('android:exported'), 'false')
  assert.equal(provider.getAttribute('android:grantUriPermissions'), 'true')
  assert.equal(provider.getAttribute('android:authorities'), '${applicationId}.updates')
  const paths = xml('android/app/src/debug/res/xml/review_update_paths.xml')
  assert.equal(paths.getElementsByTagName('cache-path')[0].getAttribute('path'), 'notive-updates/')
  const play = source('android/app/src/release/java/io/github/jnathan34/folio/AppUpdates.java')
  assert(play.includes('https://play.google.com/store/apps/details?id='))
  assert(
    !/package-archive|REQUEST_INSTALL|FileProvider|PluginMethod public .* (begin|append|finish|cancel)\(/.test(
      play,
    ),
  )
  const gradle = source('android/app/build.gradle')
  assert(gradle.includes('versionCode notiveBuild'))
  assert(gradle.includes('packages/core/build-number.txt'))
})

test('Xcode references all Swift sources, the launch storyboard and the packaged web resources', () => {
  const project = xcode.project(path('ios/App/App.xcodeproj/project.pbxproj')).parseSync()
  const groups = project.hash.project.objects
  const files = (phase) =>
    Object.values(groups[phase])
      .filter((section) => section?.files)
      .flatMap((section) =>
        section.files.map((item) => groups.PBXBuildFile[item.value].fileRef_comment),
      )
  const sources = readdirSync(path(iOS))
    .filter((name) => name.endsWith('.swift'))
    .sort()
  assert(sources.includes('VaultDevice.swift') && sources.includes('SecureSessions.swift'))
  assert.deepEqual(files('PBXSourcesBuildPhase').sort(), sources)
  const resources = files('PBXResourcesBuildPhase')
  for (const name of ['Assets.xcassets', 'public', 'LaunchScreen.storyboard', 'capacitor.config.json'])
    assert(resources.includes(name))
  const targets = Object.values(groups.XCBuildConfiguration).filter(
    (o) => o.buildSettings?.PRODUCT_BUNDLE_IDENTIFIER,
  )
  assert.equal(targets.length, 2)
  for (const { buildSettings: settings } of targets) {
    assert.equal(settings.PRODUCT_BUNDLE_IDENTIFIER, conf.appId)
    assert.equal(settings.MARKETING_VERSION, pkg.version)
    assert.equal(settings.IPHONEOS_DEPLOYMENT_TARGET, '16.0')
    assert(!settings.DEVELOPMENT_TEAM)
  }
  const info = plist.parse(source(iOS + 'Info.plist'))
  assert.equal(info.CFBundleDisplayName, conf.appName)
  assert.equal(info.UILaunchStoryboardName, 'LaunchScreen')
  assert(!info.NSAppTransportSecurity && !info.CFBundleURLTypes && !info.UIBackgroundModes)
  assert.equal(
    xml(iOS + 'Base.lproj/LaunchScreen.storyboard')
      .getElementsByTagName('imageView')[0]
      .getAttribute('image'),
    'Splash',
  )
  assert(source('ios/App/CapApp-SPM/Package.swift').includes('name: "Capacitor"'))
})

test('store and launcher imagery has the expected size and channel format', () => {
  assert(png('store/play-icon-512.png', 512, 512, 'rgba') <= 1024 * 1024)
  png('store/play-feature-1024x500.png', 1024, 500, 'rgb')
  for (const variant of ['drawable-nodpi', 'drawable-night-nodpi']) {
    png(android + 'res/' + variant + '/notive.png', 1024, 1024, 'rgba')
  }
  for (const [catalog, mode] of [
    ['AppIcon.appiconset', 'rgb'],
    ['Splash.imageset', 'rgba'],
  ]) {
    const folder = iOS + 'Assets.xcassets/' + catalog + '/'
    const entries = json(folder + 'Contents.json').images
    assert(entries.some((e) => e.appearances?.some((a) => a.value === 'dark')))
    for (const image of entries) png(folder + image.filename, 1024, 1024, mode)
  }
})
