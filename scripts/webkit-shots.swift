// pnpm shots:webkit [name=hash ...]
//
// Renders the built UI (apps/ui/dist, so run `pnpm build` first) in the
// system's WKWebView, the engine every iPhone browser uses (the desktop shell
// is Chromium), at 1440x900 and 390x844, into apps/ui/.shots/<name>-webkit-desktop.png
// and <name>-webkit-phone.png. Prints what the page reports: JavaScript errors,
// horizontal overflow, and the CSS features the interface relies on.
//
//   pnpm shots:webkit                       home
//   pnpm shots:webkit kit=#/_kit            any hash, under a name
//   pnpm shots:webkit "ani=?kinds=all&kind=animation#/"
//
// It complements `pnpm shots` (Chrome); it does not replace it. The web view
// lives in a window that is never shown, so the page counts as hidden and
// WebKit does not run animations: they are switched off before the picture is
// taken, which is also what reduced motion looks like. Nothing is clicked.
// Exits with 1 when a page reports an error or scrolls sideways.

import AppKit
import WebKit

// #filePath is as the script was invoked, so it may be relative to the working directory.
let scriptFile = URL(fileURLWithPath: #filePath, relativeTo: URL(fileURLWithPath: FileManager.default.currentDirectoryPath)).standardizedFileURL.absoluteURL
let scriptDir = scriptFile.deletingLastPathComponent()
let uiDir = scriptDir.deletingLastPathComponent().appendingPathComponent("apps/ui")
let index = uiDir.appendingPathComponent("dist/index.html")
let outDir = uiDir.appendingPathComponent(".shots")
let viewports: [(String, CGFloat, CGFloat)] = [("desktop", 1440, 900), ("phone", 390, 844)]

guard FileManager.default.fileExists(atPath: index.path) else {
  FileHandle.standardError.write("No build at \(index.path). Run `pnpm build` first.\n".data(using: .utf8)!)
  exit(1)
}
try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)

var targets = CommandLine.arguments.dropFirst().map { argument -> (String, String) in
  let parts = argument.split(separator: "=", maxSplits: 1).map(String.init)
  return (parts[0], parts.count > 1 ? parts[1] : "#/")
}
if targets.isEmpty { targets = [("home", "#/")] }
var jobs = targets.flatMap { target in viewports.map { (target.0, target.1, $0.0, $0.1, $0.2) } }
var failed = false

let hook = """
window.addEventListener('error', (e) => webkit.messageHandlers.log.postMessage('error: ' + e.message));
window.addEventListener('unhandledrejection', (e) => webkit.messageHandlers.log.postMessage('rejection: ' + e.reason));
const consoleError = console.error;
console.error = (...a) => { webkit.messageHandlers.log.postMessage('console.error: ' + a.join(' ')); consoleError(...a); };
document.addEventListener('DOMContentLoaded', () => {
  const style = document.createElement('style');
  style.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }';
  document.head.appendChild(style);
});
"""

let probe = """
JSON.stringify({
  overflow: document.documentElement.scrollWidth > window.innerWidth,
  missing: [
    ['has', CSS.supports('selector(:has(a))')],
    ['container queries', CSS.supports('container-type: inline-size') && CSS.supports('width: 1cqw')],
    ['backdrop-filter', CSS.supports('backdrop-filter: blur(1px)') || CSS.supports('-webkit-backdrop-filter: blur(1px)')],
    ['cascade layers', typeof CSSLayerBlockRule !== 'undefined'],
    ['text-wrap: balance', CSS.supports('text-wrap: balance')],
    ['dialog', typeof HTMLDialogElement !== 'undefined'],
    ['inert', 'inert' in HTMLElement.prototype],
    ['mask-image', CSS.supports('mask-image: none') || CSS.supports('-webkit-mask-image: none')],
  ].filter((f) => !f[1]).map((f) => f[0]),
  heading: (document.querySelector('h1') || {}).textContent || null,
})
"""

final class Runner: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
  var window: NSWindow?
  var web: WKWebView?
  var file = URL(fileURLWithPath: "/dev/null")
  var messages: [String] = []

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    messages.append("\(message.body)")
  }

  func next() {
    guard !jobs.isEmpty else { exit(failed ? 1 : 0) }
    let (name, target, viewport, width, height) = jobs.removeFirst()
    file = outDir.appendingPathComponent("\(name)-webkit-\(viewport).png")
    messages = []

    let config = WKWebViewConfiguration()
    config.userContentController.addUserScript(WKUserScript(source: hook, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    config.userContentController.add(self, name: "log")
    config.websiteDataStore = .nonPersistent()
    let view = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: config)
    view.navigationDelegate = self
    let frame = NSRect(x: -10000, y: -10000, width: width, height: height)
    let host = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
    host.contentView = view
    host.orderBack(nil)
    web = view
    window = host

    // "?query#hash" or "#hash".
    var url = URLComponents(url: index, resolvingAgainstBaseURL: false)!
    if target.hasPrefix("?") {
      let parts = target.dropFirst().split(separator: "#", maxSplits: 1).map(String.init)
      url.percentEncodedQuery = parts[0].addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed)
      url.fragment = parts.count > 1 ? parts[1] : "/"
    } else {
      url.fragment = String(target.drop(while: { $0 == "#" }))
    }
    view.loadFileURL(url.url!, allowingReadAccessTo: index.deletingLastPathComponent())
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    // Give the app a moment to load its data and settle.
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
      webView.evaluateJavaScript(probe) { value, _ in
        webView.takeSnapshot(with: nil) { image, error in
          if let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
            try? png.write(to: self.file)
            print(self.file.path)
          } else {
            failed = true
            print("  no picture: \(error?.localizedDescription ?? "unknown")")
          }
          let report = (value as? String) ?? ""
          if report.contains("\"overflow\":true") { failed = true; print("  scrolls sideways") }
          if !report.contains("\"missing\":[]") { print("  \(report)") }
          for message in self.messages { failed = true; print("  \(message)") }
          self.next()
        }
      }
    }
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail(error) }
  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { fail(error) }
  func fail(_ error: Error) {
    failed = true
    print("  did not load: \(error.localizedDescription)")
    next()
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let runner = Runner()
// A page that never finishes must not hang the run.
DispatchQueue.main.asyncAfter(deadline: .now() + 20 + 6 * Double(jobs.count)) {
  print("timed out")
  exit(1)
}
runner.next()
app.run()
