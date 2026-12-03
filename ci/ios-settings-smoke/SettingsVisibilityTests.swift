import XCTest

final class SettingsVisibilityTests: XCTestCase {
    @MainActor
    func testSettingsIsVisible() {
        continueAfterFailure = false
        let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
        settings.launch()

        let row = settings.descendants(matching: .any)
            .matching(NSPredicate(format: "label == %@ OR label == %@", "Airplane Mode", "General"))
            .firstMatch
        XCTAssertTrue(
            row.waitForExistence(timeout: 20),
            "Expected an Apple Settings row in the accessibility hierarchy"
        )
        XCTAssertEqual(settings.state, .runningForeground)
    }
}
