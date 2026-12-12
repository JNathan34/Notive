import SwiftUI
import Capacitor

@main
struct NotiveApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            CapacitorView()
                .ignoresSafeArea(.container)
                .overlay {
                    if phase == .background {
                        ZStack {
                            Color(uiColor: .systemBackground)
                            Image("Splash").resizable().scaledToFit().frame(width: 112, height: 112)
                        }.ignoresSafeArea()
                    }
                }
        }
    }
}
