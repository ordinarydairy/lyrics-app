import CoreLocation

/// Keeps Verse running in the background while a Live Activity needs new lines.
///
/// iOS stops an app a few seconds after it leaves the screen, and takes no updates for a Live Activity from one that stays
/// awake by playing sound. Following a location is the way that is left without a server. It is as rough as iOS offers,
/// and Verse does not look at it.
@MainActor
final class StayAwake: NSObject, CLLocationManagerDelegate {
    /// Runs when the listener does not allow it.
    var onRefused: () -> Void = {}
    private let manager = CLLocationManager()
    private var session: CLBackgroundActivitySession?
    private var isWanted = false

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyThreeKilometers
        manager.distanceFilter = 3000
        manager.pausesLocationUpdatesAutomatically = false
    }

    /// Only works while Verse is on screen.
    func start() {
        isWanted = true
        follow()
    }

    func stop() {
        isWanted = false
        manager.stopUpdatingLocation()
        session?.invalidate()
        session = nil
    }

    private func follow() {
        guard isWanted else { return }
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse, .authorizedAlways:
            guard session == nil else { return }
            session = CLBackgroundActivitySession()
            manager.allowsBackgroundLocationUpdates = true
            manager.startUpdatingLocation()
        default:
            stop()
            onRefused()
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) { Task { @MainActor in follow() } }
    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {}
    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {}
}
