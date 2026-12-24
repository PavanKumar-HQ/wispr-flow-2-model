//! Scoped, permission-aware macOS Accessibility (`AXUIElement`) skill adapter.
//!
//! Safety boundaries:
//! - Checks real macOS Accessibility permission (`AXIsProcessTrusted`) before every call.
//! - Zero screenshots, zero cloud calls, zero AppleScript/shell fallback.
//! - Requires an unambiguous single control match before pressing anything.
//! - Treats window titles, labels, and selected text as untrusted data.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AxControlMatch {
    pub role: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AxInspectionResult {
    pub permission_granted: bool,
    pub frontmost_app: Option<String>,
    pub window_title: Option<String>,
    pub focused_role: Option<String>,
    pub selected_text: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AxActionStatus {
    SucceededVerified,
    SucceededUnverified,
    PermissionDenied,
    AmbiguousTarget,
    NotFound,
    UnsupportedRole,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AxActionResult {
    pub status: AxActionStatus,
    pub target_label: String,
    pub message: String,
    pub matches: Vec<AxControlMatch>,
    pub verified: bool,
}

/// Only allow safe interactive roles for Phase 2 press operations.
pub fn is_allowed_press_role(role: &str) -> bool {
    matches!(role, "AXButton" | "AXTab" | "AXRadioButton" | "AXMenuButton")
}

/// Pure, testable target resolver: enforces an unambiguous single match.
pub fn resolve_unique_control_match(
    controls: &[AxControlMatch],
    requested_label: &str,
) -> Result<AxControlMatch, AxActionResult> {
    let needle = requested_label.trim().to_lowercase();
    if needle.is_empty() {
        return Err(AxActionResult {
            status: AxActionStatus::NotFound,
            target_label: requested_label.to_string(),
            message: "Control label cannot be empty.".to_string(),
            matches: Vec::new(),
            verified: false,
        });
    }

    let exact: Vec<AxControlMatch> = controls
        .iter()
        .filter(|c| c.label.trim().to_lowercase() == needle && is_allowed_press_role(&c.role))
        .cloned()
        .collect();

    if exact.len() == 1 {
        return Ok(exact[0].clone());
    }
    if exact.len() > 1 {
        return Err(AxActionResult {
            status: AxActionStatus::AmbiguousTarget,
            target_label: requested_label.to_string(),
            message: format!(
                "Multiple controls match \"{}\". Please clarify which one.",
                requested_label.trim()
            ),
            matches: exact,
            verified: false,
        });
    }

    // Check if a matching control exists with an unsupported role
    if controls
        .iter()
        .any(|c| c.label.trim().to_lowercase() == needle && !is_allowed_press_role(&c.role))
    {
        return Err(AxActionResult {
            status: AxActionStatus::UnsupportedRole,
            target_label: requested_label.to_string(),
            message: format!(
                "Control \"{}\" was found, but its role is not in the Phase 2 allowlist.",
                requested_label.trim()
            ),
            matches: Vec::new(),
            verified: false,
        });
    }

    Err(AxActionResult {
        status: AxActionStatus::NotFound,
        target_label: requested_label.to_string(),
        message: format!("No accessible control matched \"{}\".", requested_label.trim()),
        matches: Vec::new(),
        verified: false,
    })
}

pub fn permission_denied_inspection() -> AxInspectionResult {
    AxInspectionResult {
        permission_granted: false,
        frontmost_app: None,
        window_title: None,
        focused_role: None,
        selected_text: None,
        error: Some(
            "Accessibility permission is not granted. Enable VoxQuest in System Settings -> Privacy & Security -> Accessibility."
                .to_string(),
        ),
    }
}

#[cfg(target_os = "macos")]
mod macos_ax {
    use super::*;
    use core_foundation::array::CFArray;
    use core_foundation::base::{CFRelease, CFTypeRef, TCFType};
    use core_foundation::string::CFString;
    use std::ffi::c_void;
    use std::ptr;

    type AXUIElementRef = *const c_void;
    type AXError = i32;
    const K_AX_ERROR_SUCCESS: AXError = 0;

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXUIElementCreateSystemWide() -> AXUIElementRef;
        fn AXUIElementCopyAttributeValue(
            element: AXUIElementRef,
            attribute: CFTypeRef,
            value: *mut CFTypeRef,
        ) -> AXError;
        fn AXUIElementPerformAction(element: AXUIElementRef, action: CFTypeRef) -> AXError;
    }

    unsafe fn copy_attr(element: AXUIElementRef, name: &str) -> Option<CFTypeRef> {
        if element.is_null() {
            return None;
        }
        let attr = CFString::new(name);
        let mut val: CFTypeRef = ptr::null();
        let err = AXUIElementCopyAttributeValue(element, attr.as_CFTypeRef(), &mut val);
        if err == K_AX_ERROR_SUCCESS && !val.is_null() {
            Some(val)
        } else {
            None
        }
    }

    unsafe fn copy_string_attr(element: AXUIElementRef, name: &str) -> Option<String> {
        let val = copy_attr(element, name)?;
        let cf_str = CFString::wrap_under_create_rule(val as _);
        let s = cf_str.to_string();
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    }

    pub fn inspect_frontmost() -> AxInspectionResult {
        if !crate::safety_service::is_accessibility_granted() {
            return permission_denied_inspection();
        }

        unsafe {
            let sys = AXUIElementCreateSystemWide();
            if sys.is_null() {
                return AxInspectionResult {
                    permission_granted: true,
                    frontmost_app: None,
                    window_title: None,
                    focused_role: None,
                    selected_text: None,
                    error: Some("Unable to create AXUIElement system-wide handle.".to_string()),
                };
            }

            let app_ref = copy_attr(sys, "AXFocusedApplication").unwrap_or(ptr::null());
            let frontmost_app = if !app_ref.is_null() {
                copy_string_attr(app_ref, "AXTitle")
            } else {
                None
            };

            let win_ref = if !app_ref.is_null() {
                copy_attr(app_ref, "AXFocusedWindow").unwrap_or(ptr::null())
            } else {
                ptr::null()
            };
            let window_title = if !win_ref.is_null() {
                copy_string_attr(win_ref, "AXTitle")
            } else {
                None
            };

            let focused_ref = copy_attr(sys, "AXFocusedUIElement").unwrap_or(ptr::null());
            let focused_role = if !focused_ref.is_null() {
                copy_string_attr(focused_ref, "AXRole")
            } else {
                None
            };
            let selected_text = if !focused_ref.is_null() {
                copy_string_attr(focused_ref, "AXSelectedText")
                    .map(|s| if s.len() > 500 { s[..500].to_string() } else { s })
            } else {
                None
            };

            if !focused_ref.is_null() {
                CFRelease(focused_ref);
            }
            if !win_ref.is_null() {
                CFRelease(win_ref);
            }
            if !app_ref.is_null() {
                CFRelease(app_ref);
            }
            CFRelease(sys);

            AxInspectionResult {
                permission_granted: true,
                frontmost_app,
                window_title,
                focused_role,
                selected_text,
                error: None,
            }
        }
    }

    unsafe fn collect_controls(
        element: AXUIElementRef,
        depth: u8,
        out: &mut Vec<(AXUIElementRef, AxControlMatch)>,
        limit: usize,
    ) {
        if element.is_null() || depth > 5 || out.len() >= limit {
            return;
        }
        if let Some(role) = copy_string_attr(element, "AXRole") {
            let title = copy_string_attr(element, "AXTitle")
                .or_else(|| copy_string_attr(element, "AXDescription"));
            if let Some(label) = title {
                if is_allowed_press_role(&role) {
                    out.push((
                        element,
                        AxControlMatch {
                            role,
                            label: label.trim().to_string(),
                        },
                    ));
                    return;
                }
            }
        }
        if let Some(children_ref) = copy_attr(element, "AXChildren") {
            let arr: CFArray<CFTypeRef> = CFArray::wrap_under_create_rule(children_ref as _);
            for i in 0..arr.len() {
                if out.len() >= limit {
                    break;
                }
                if let Some(child_ref) = arr.get(i) {
                    let child = *child_ref;
                    if !child.is_null() {
                        collect_controls(child, depth + 1, out, limit);
                    }
                }
            }
        }
    }

    pub fn press_unique_control(target_label: &str) -> AxActionResult {
        if !crate::safety_service::is_accessibility_granted() {
            return AxActionResult {
                status: AxActionStatus::PermissionDenied,
                target_label: target_label.to_string(),
                message: "Accessibility permission not granted. Enable VoxQuest in System Settings -> Privacy & Security -> Accessibility.".to_string(),
                matches: Vec::new(),
                verified: false,
            };
        }

        unsafe {
            let sys = AXUIElementCreateSystemWide();
            if sys.is_null() {
                return AxActionResult {
                    status: AxActionStatus::Failed,
                    target_label: target_label.to_string(),
                    message: "Unable to create AXUIElement handle.".to_string(),
                    matches: Vec::new(),
                    verified: false,
                };
            }
            let app_ref = match copy_attr(sys, "AXFocusedApplication") {
                Some(r) => r,
                None => {
                    CFRelease(sys);
                    return AxActionResult {
                        status: AxActionStatus::NotFound,
                        target_label: target_label.to_string(),
                        message: "No focused application available.".to_string(),
                        matches: Vec::new(),
                        verified: false,
                    };
                }
            };
            let win_ref = match copy_attr(app_ref, "AXFocusedWindow") {
                Some(r) => r,
                None => {
                    CFRelease(app_ref);
                    CFRelease(sys);
                    return AxActionResult {
                        status: AxActionStatus::NotFound,
                        target_label: target_label.to_string(),
                        message: "No focused window available.".to_string(),
                        matches: Vec::new(),
                        verified: false,
                    };
                }
            };

            let mut found: Vec<(AXUIElementRef, AxControlMatch)> = Vec::new();
            collect_controls(win_ref, 0, &mut found, 120);
            let meta_only: Vec<AxControlMatch> = found.iter().map(|(_, m)| m.clone()).collect();
            let resolved = resolve_unique_control_match(&meta_only, target_label);

            let result = match resolved {
                Err(err) => err,
                Ok(chosen) => {
                    let elem = found
                        .iter()
                        .find(|(_, m)| m.role == chosen.role && m.label == chosen.label)
                        .map(|(e, _)| *e);
                    if let Some(el) = elem {
                        let action = CFString::new("AXPress");
                        let err = AXUIElementPerformAction(el, action.as_CFTypeRef());
                        if err == K_AX_ERROR_SUCCESS {
                            AxActionResult {
                                status: AxActionStatus::SucceededUnverified,
                                target_label: chosen.label.clone(),
                                message: format!("Pressed \"{}\" ({}). Post-action UI change is not independently verified.", chosen.label, chosen.role),
                                matches: vec![chosen],
                                verified: false,
                            }
                        } else {
                            AxActionResult {
                                status: AxActionStatus::Failed,
                                target_label: chosen.label,
                                message: format!("AXPress failed with macOS AXError {}.", err),
                                matches: Vec::new(),
                                verified: false,
                            }
                        }
                    } else {
                        AxActionResult {
                            status: AxActionStatus::Failed,
                            target_label: target_label.to_string(),
                            message: "Matched control handle became unavailable.".to_string(),
                            matches: Vec::new(),
                            verified: false,
                        }
                    }
                }
            };

            CFRelease(win_ref);
            CFRelease(app_ref);
            CFRelease(sys);
            result
        }
    }
}

pub fn inspect_frontmost_context() -> AxInspectionResult {
    #[cfg(target_os = "macos")]
    {
        macos_ax::inspect_frontmost()
    }
    #[cfg(not(target_os = "macos"))]
    {
        AxInspectionResult {
            permission_granted: false,
            frontmost_app: None,
            window_title: None,
            focused_role: None,
            selected_text: None,
            error: Some("Accessibility AXUIElement skill is only supported on macOS.".to_string()),
        }
    }
}

pub fn press_unique_button(target_label: &str) -> AxActionResult {
    #[cfg(target_os = "macos")]
    {
        macos_ax::press_unique_control(target_label)
    }
    #[cfg(not(target_os = "macos"))]
    {
        AxActionResult {
            status: AxActionStatus::Failed,
            target_label: target_label.to_string(),
            message: "Accessibility AXUIElement skill is only supported on macOS.".to_string(),
            matches: Vec::new(),
            verified: false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_unique_control_match_succeeds_for_single_button() {
        let controls = vec![
            AxControlMatch {
                role: "AXButton".to_string(),
                label: "Export".to_string(),
            },
            AxControlMatch {
                role: "AXButton".to_string(),
                label: "Cancel".to_string(),
            },
        ];
        let matched = resolve_unique_control_match(&controls, "export").unwrap();
        assert_eq!(matched.label, "Export");
        assert_eq!(matched.role, "AXButton");
    }

    #[test]
    fn test_resolve_unique_control_match_rejects_ambiguous_controls() {
        let controls = vec![
            AxControlMatch {
                role: "AXButton".to_string(),
                label: "Save".to_string(),
            },
            AxControlMatch {
                role: "AXTab".to_string(),
                label: "Save".to_string(),
            },
        ];
        let err = resolve_unique_control_match(&controls, "Save").unwrap_err();
        assert_eq!(err.status, AxActionStatus::AmbiguousTarget);
        assert_eq!(err.matches.len(), 2);
        assert!(!err.verified);
    }

    #[test]
    fn test_resolve_unique_control_match_rejects_unsupported_role() {
        let controls = vec![AxControlMatch {
            role: "AXStaticText".to_string(),
            label: "Delete Account".to_string(),
        }];
        let err = resolve_unique_control_match(&controls, "Delete Account").unwrap_err();
        assert_eq!(err.status, AxActionStatus::UnsupportedRole);
    }

    #[test]
    fn test_resolve_unique_control_match_handles_missing_and_empty() {
        let controls = vec![AxControlMatch {
            role: "AXButton".to_string(),
            label: "OK".to_string(),
        }];
        assert_eq!(
            resolve_unique_control_match(&controls, "   ").unwrap_err().status,
            AxActionStatus::NotFound
        );
        assert_eq!(
            resolve_unique_control_match(&controls, "Missing").unwrap_err().status,
            AxActionStatus::NotFound
        );
    }

    #[test]
    fn test_permission_denied_inspection_explains_remediation() {
        let res = permission_denied_inspection();
        assert!(!res.permission_granted);
        assert!(res.error.unwrap().contains("Accessibility"));
    }
}
