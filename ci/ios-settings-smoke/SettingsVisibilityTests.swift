import XCTest

final class SettingsVisibilityTests: XCTestCase {
    @MainActor
    func testOwnedAppIsVisible() {
        continueAfterFailure = false
        print("QA_OWNED_UI_CASE_ENTERED")
        let app = XCUIApplication()
        app.launch()
        print("QA_OWNED_UI_APP_LAUNCHED")

        XCTAssertTrue(
            app.staticTexts["Settings Smoke"].waitForExistence(timeout: 20),
            "Expected the QA host application's accessibility label"
        )
        XCTAssertEqual(app.state, .runningForeground)
    }
}
