import UIKit
import WebKit
import Capacitor
import CapApp_SPM

class ShensiViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        registerShensiPlugins(on: bridge)
        let back = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(backFromEdge(_:)))
        back.edges = .left
        bridge?.webView?.addGestureRecognizer(back)
#if DEBUG && targetEnvironment(simulator)
        if ProcessInfo.processInfo.arguments.contains("--verify-local-library") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.verifyLocalLibrary(attempt: 0) }
        }
#endif
    }
    @objc private func backFromEdge(_ gesture: UIScreenEdgePanGestureRecognizer) {
        guard gesture.state == .ended, gesture.translation(in: view).x > 55 else { return }
        bridge?.webView?.evaluateJavaScript("document.querySelector('#app')?.navigateBack?.()")
    }
#if DEBUG && targetEnvironment(simulator)
    private func verifyLocalLibrary(attempt: Int) {
        guard let view = bridge?.webView else { return }
        let check = """
        if (!document.querySelector('#app button')) return 'loading';
        const invoke=(plugin,command,options={})=>window.Capacitor.nativePromise(plugin,command,options);
        const key='ios-smoke', value=JSON.stringify({schemaVersion:1,notebook:{id:key,title:'签名验收'},documents:{},histories:{},tree:[]});
        const before=await invoke('ShensiStorage','read',{key});
        if (before.revision===0) await invoke('ShensiStorage','compareAndSwap',{key,expectedRevision:0,value});
        const after=await invoke('ShensiStorage','read',{key});
        if(after.value!==value || after.revision!==1) throw Error('document readback');
        const list=await invoke('ShensiStorage','list');
        if(!list.keys.includes(key)) throw Error('document listing');
        await invoke('ShensiSecureVault','set',{key,value:'synthetic'});
        if ((await invoke('ShensiSecureVault','get',{key})).value!=='synthetic') throw Error('keychain readback');
        await invoke('ShensiSecureVault','remove',{key});
        return before.revision===0?'created':'reopened';
        """
        view.callAsyncJavaScript(check, arguments: [:], in: nil, in: .page) { result in
            if case let .success(raw) = result, let value = raw as? String, ["created","reopened"].contains(value) {
                try? value.write(to: FileManager.default.temporaryDirectory.appendingPathComponent("shensi-smoke-" + value), atomically:true, encoding:.utf8)
            } else if attempt < 60 {
                if case let .failure(error) = result {
                    try? error.localizedDescription.write(to:FileManager.default.temporaryDirectory.appendingPathComponent("smoke-error"),atomically:true,encoding:.utf8)
                }
                DispatchQueue.main.asyncAfter(deadline:.now()+1) { self.verifyLocalLibrary(attempt:attempt+1) }
            }
        }
    }
#endif
}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }
}
