"""WebView2 COM interfaces as the SDK header defines them: GENERATED, do not edit (#1281).

Written by native/packaging/windows/webview2_abi_gen.py from the C vtable structs of WebView2.h in
the Microsoft.Web.WebView2 NuGet package 1.0.4402.50 (header sha256 048394849ecbb20f1c60f1f6adfe08d0b78bf9ab17d22193f8876d911db2b17d).
Each interface: its IID, its base, the number of vtable slots (IUnknown's three included) and its
OWN methods in slot order, each with its return type and parameters (direction, C type, name).
platform/windows/webview2.py turns this into comtypes interfaces. Data only: importable anywhere.
"""

SDK_VERSION = '1.0.4402.50'
HEADER_SHA256 = '048394849ecbb20f1c60f1f6adfe08d0b78bf9ab17d22193f8876d911db2b17d'

INTERFACES = {
    'ICoreWebView2Environment': {
        "iid": 'b96d755e-0319-4e92-a296-23436f46a1fc', "base": 'IUnknown', "slots": 8,
        "methods": [
            ('CreateCoreWebView2Controller', 'HRESULT', (('in', 'HWND', 'parentWindow'), ('in', 'ICoreWebView2CreateCoreWebView2ControllerCompletedHandler*', 'handler'))),
            ('CreateWebResourceResponse', 'HRESULT', (('in', 'IStream*', 'content'), ('in', 'int', 'statusCode'), ('in', 'LPCWSTR', 'reasonPhrase'), ('in', 'LPCWSTR', 'headers'), ('out retval', 'ICoreWebView2WebResourceResponse**', 'response'))),
            ('get_BrowserVersionString', 'HRESULT', (('out retval', 'LPWSTR*', 'versionInfo'),)),
            ('add_NewBrowserVersionAvailable', 'HRESULT', (('in', 'ICoreWebView2NewBrowserVersionAvailableEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_NewBrowserVersionAvailable', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
        ],
    },
    'ICoreWebView2Controller': {
        "iid": '4d00c0d1-9434-4eb6-8078-8697a560334f', "base": 'IUnknown', "slots": 26,
        "methods": [
            ('get_IsVisible', 'HRESULT', (('out retval', 'BOOL*', 'isVisible'),)),
            ('put_IsVisible', 'HRESULT', (('in', 'BOOL', 'isVisible'),)),
            ('get_Bounds', 'HRESULT', (('out retval', 'RECT*', 'bounds'),)),
            ('put_Bounds', 'HRESULT', (('in', 'RECT', 'bounds'),)),
            ('get_ZoomFactor', 'HRESULT', (('out retval', 'double*', 'zoomFactor'),)),
            ('put_ZoomFactor', 'HRESULT', (('in', 'double', 'zoomFactor'),)),
            ('add_ZoomFactorChanged', 'HRESULT', (('in', 'ICoreWebView2ZoomFactorChangedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_ZoomFactorChanged', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('SetBoundsAndZoomFactor', 'HRESULT', (('in', 'RECT', 'bounds'), ('in', 'double', 'zoomFactor'))),
            ('MoveFocus', 'HRESULT', (('in', 'COREWEBVIEW2_MOVE_FOCUS_REASON', 'reason'),)),
            ('add_MoveFocusRequested', 'HRESULT', (('in', 'ICoreWebView2MoveFocusRequestedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_MoveFocusRequested', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_GotFocus', 'HRESULT', (('in', 'ICoreWebView2FocusChangedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_GotFocus', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_LostFocus', 'HRESULT', (('in', 'ICoreWebView2FocusChangedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_LostFocus', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_AcceleratorKeyPressed', 'HRESULT', (('in', 'ICoreWebView2AcceleratorKeyPressedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_AcceleratorKeyPressed', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('get_ParentWindow', 'HRESULT', (('out retval', 'HWND*', 'parentWindow'),)),
            ('put_ParentWindow', 'HRESULT', (('in', 'HWND', 'parentWindow'),)),
            ('NotifyParentWindowPositionChanged', 'HRESULT', ()),
            ('Close', 'HRESULT', ()),
            ('get_CoreWebView2', 'HRESULT', (('out retval', 'ICoreWebView2**', 'coreWebView2'),)),
        ],
    },
    'ICoreWebView2': {
        "iid": '76eceacb-0462-4d94-ac83-423a6793775e', "base": 'IUnknown', "slots": 61,
        "methods": [
            ('get_Settings', 'HRESULT', (('out retval', 'ICoreWebView2Settings**', 'settings'),)),
            ('get_Source', 'HRESULT', (('out retval', 'LPWSTR*', 'uri'),)),
            ('Navigate', 'HRESULT', (('in', 'LPCWSTR', 'uri'),)),
            ('NavigateToString', 'HRESULT', (('in', 'LPCWSTR', 'htmlContent'),)),
            ('add_NavigationStarting', 'HRESULT', (('in', 'ICoreWebView2NavigationStartingEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_NavigationStarting', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_ContentLoading', 'HRESULT', (('in', 'ICoreWebView2ContentLoadingEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_ContentLoading', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_SourceChanged', 'HRESULT', (('in', 'ICoreWebView2SourceChangedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_SourceChanged', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_HistoryChanged', 'HRESULT', (('in', 'ICoreWebView2HistoryChangedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_HistoryChanged', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_NavigationCompleted', 'HRESULT', (('in', 'ICoreWebView2NavigationCompletedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_NavigationCompleted', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_FrameNavigationStarting', 'HRESULT', (('in', 'ICoreWebView2NavigationStartingEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_FrameNavigationStarting', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_FrameNavigationCompleted', 'HRESULT', (('in', 'ICoreWebView2NavigationCompletedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_FrameNavigationCompleted', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_ScriptDialogOpening', 'HRESULT', (('in', 'ICoreWebView2ScriptDialogOpeningEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_ScriptDialogOpening', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_PermissionRequested', 'HRESULT', (('in', 'ICoreWebView2PermissionRequestedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_PermissionRequested', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_ProcessFailed', 'HRESULT', (('in', 'ICoreWebView2ProcessFailedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_ProcessFailed', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('AddScriptToExecuteOnDocumentCreated', 'HRESULT', (('in', 'LPCWSTR', 'javaScript'), ('in', 'ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler*', 'handler'))),
            ('RemoveScriptToExecuteOnDocumentCreated', 'HRESULT', (('in', 'LPCWSTR', 'id'),)),
            ('ExecuteScript', 'HRESULT', (('in', 'LPCWSTR', 'javaScript'), ('in', 'ICoreWebView2ExecuteScriptCompletedHandler*', 'handler'))),
            ('CapturePreview', 'HRESULT', (('in', 'COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT', 'imageFormat'), ('in', 'IStream*', 'imageStream'), ('in', 'ICoreWebView2CapturePreviewCompletedHandler*', 'handler'))),
            ('Reload', 'HRESULT', ()),
            ('PostWebMessageAsJson', 'HRESULT', (('in', 'LPCWSTR', 'webMessageAsJson'),)),
            ('PostWebMessageAsString', 'HRESULT', (('in', 'LPCWSTR', 'webMessageAsString'),)),
            ('add_WebMessageReceived', 'HRESULT', (('in', 'ICoreWebView2WebMessageReceivedEventHandler*', 'handler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_WebMessageReceived', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('CallDevToolsProtocolMethod', 'HRESULT', (('in', 'LPCWSTR', 'methodName'), ('in', 'LPCWSTR', 'parametersAsJson'), ('in', 'ICoreWebView2CallDevToolsProtocolMethodCompletedHandler*', 'handler'))),
            ('get_BrowserProcessId', 'HRESULT', (('out retval', 'UINT32*', 'value'),)),
            ('get_CanGoBack', 'HRESULT', (('out retval', 'BOOL*', 'canGoBack'),)),
            ('get_CanGoForward', 'HRESULT', (('out retval', 'BOOL*', 'canGoForward'),)),
            ('GoBack', 'HRESULT', ()),
            ('GoForward', 'HRESULT', ()),
            ('GetDevToolsProtocolEventReceiver', 'HRESULT', (('in', 'LPCWSTR', 'eventName'), ('out retval', 'ICoreWebView2DevToolsProtocolEventReceiver**', 'receiver'))),
            ('Stop', 'HRESULT', ()),
            ('add_NewWindowRequested', 'HRESULT', (('in', 'ICoreWebView2NewWindowRequestedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_NewWindowRequested', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_DocumentTitleChanged', 'HRESULT', (('in', 'ICoreWebView2DocumentTitleChangedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_DocumentTitleChanged', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('get_DocumentTitle', 'HRESULT', (('out retval', 'LPWSTR*', 'title'),)),
            ('AddHostObjectToScript', 'HRESULT', (('in', 'LPCWSTR', 'name'), ('in', 'VARIANT*', 'object'))),
            ('RemoveHostObjectFromScript', 'HRESULT', (('in', 'LPCWSTR', 'name'),)),
            ('OpenDevToolsWindow', 'HRESULT', ()),
            ('add_ContainsFullScreenElementChanged', 'HRESULT', (('in', 'ICoreWebView2ContainsFullScreenElementChangedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_ContainsFullScreenElementChanged', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('get_ContainsFullScreenElement', 'HRESULT', (('out retval', 'BOOL*', 'containsFullScreenElement'),)),
            ('add_WebResourceRequested', 'HRESULT', (('in', 'ICoreWebView2WebResourceRequestedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_WebResourceRequested', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('AddWebResourceRequestedFilter', 'HRESULT', (('in', 'const LPCWSTR', 'uri'), ('in', 'const COREWEBVIEW2_WEB_RESOURCE_CONTEXT', 'resourceContext'))),
            ('RemoveWebResourceRequestedFilter', 'HRESULT', (('in', 'const LPCWSTR', 'uri'), ('in', 'const COREWEBVIEW2_WEB_RESOURCE_CONTEXT', 'resourceContext'))),
            ('add_WindowCloseRequested', 'HRESULT', (('in', 'ICoreWebView2WindowCloseRequestedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_WindowCloseRequested', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
        ],
    },
    'ICoreWebView2_2': {
        "iid": '9e8f0cf8-e670-4b5e-b2bc-73e061e3184c', "base": 'ICoreWebView2', "slots": 68,
        "methods": [
            ('add_WebResourceResponseReceived', 'HRESULT', (('in', 'ICoreWebView2WebResourceResponseReceivedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_WebResourceResponseReceived', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('NavigateWithWebResourceRequest', 'HRESULT', (('in', 'ICoreWebView2WebResourceRequest*', 'request'),)),
            ('add_DOMContentLoaded', 'HRESULT', (('in', 'ICoreWebView2DOMContentLoadedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_DOMContentLoaded', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('get_CookieManager', 'HRESULT', (('out retval', 'ICoreWebView2CookieManager**', 'cookieManager'),)),
            ('get_Environment', 'HRESULT', (('out retval', 'ICoreWebView2Environment**', 'environment'),)),
        ],
    },
    'ICoreWebView2_3': {
        "iid": 'a0d6df20-3b92-416d-aa0c-437a9c727857', "base": 'ICoreWebView2_2', "slots": 73,
        "methods": [
            ('TrySuspend', 'HRESULT', (('in', 'ICoreWebView2TrySuspendCompletedHandler*', 'handler'),)),
            ('Resume', 'HRESULT', ()),
            ('get_IsSuspended', 'HRESULT', (('out retval', 'BOOL*', 'isSuspended'),)),
            ('SetVirtualHostNameToFolderMapping', 'HRESULT', (('in', 'LPCWSTR', 'hostName'), ('in', 'LPCWSTR', 'folderPath'), ('in', 'COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND', 'accessKind'))),
            ('ClearVirtualHostNameToFolderMapping', 'HRESULT', (('in', 'LPCWSTR', 'hostName'),)),
        ],
    },
    'ICoreWebView2_4': {
        "iid": '20d02d59-6df2-42dc-bd06-f98a694b1302', "base": 'ICoreWebView2_3', "slots": 77,
        "methods": [
            ('add_FrameCreated', 'HRESULT', (('in', 'ICoreWebView2FrameCreatedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_FrameCreated', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('add_DownloadStarting', 'HRESULT', (('in', 'ICoreWebView2DownloadStartingEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_DownloadStarting', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
        ],
    },
    'ICoreWebView2_5': {
        "iid": 'bedb11b8-d63c-11eb-b8bc-0242ac130003', "base": 'ICoreWebView2_4', "slots": 79,
        "methods": [
            ('add_ClientCertificateRequested', 'HRESULT', (('in', 'ICoreWebView2ClientCertificateRequestedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_ClientCertificateRequested', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
        ],
    },
    'ICoreWebView2_6': {
        "iid": '499aadac-d92c-4589-8a75-111bfc167795', "base": 'ICoreWebView2_5', "slots": 80,
        "methods": [
            ('OpenTaskManagerWindow', 'HRESULT', ()),
        ],
    },
    'ICoreWebView2_7': {
        "iid": '79c24d83-09a3-45ae-9418-487f32a58740', "base": 'ICoreWebView2_6', "slots": 81,
        "methods": [
            ('PrintToPdf', 'HRESULT', (('in', 'LPCWSTR', 'ResultFilePath'), ('in', 'ICoreWebView2PrintSettings*', 'printSettings'), ('in', 'ICoreWebView2PrintToPdfCompletedHandler*', 'handler'))),
        ],
    },
    'ICoreWebView2_8': {
        "iid": 'e9632730-6e1e-43ab-b7b8-7b2c9e62e094', "base": 'ICoreWebView2_7', "slots": 88,
        "methods": [
            ('add_IsMutedChanged', 'HRESULT', (('in', 'ICoreWebView2IsMutedChangedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_IsMutedChanged', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('get_IsMuted', 'HRESULT', (('out retval', 'BOOL*', 'value'),)),
            ('put_IsMuted', 'HRESULT', (('in', 'BOOL', 'value'),)),
            ('add_IsDocumentPlayingAudioChanged', 'HRESULT', (('in', 'ICoreWebView2IsDocumentPlayingAudioChangedEventHandler*', 'eventHandler'), ('out', 'EventRegistrationToken*', 'token'))),
            ('remove_IsDocumentPlayingAudioChanged', 'HRESULT', (('in', 'EventRegistrationToken', 'token'),)),
            ('get_IsDocumentPlayingAudio', 'HRESULT', (('out retval', 'BOOL*', 'value'),)),
        ],
    },
    'ICoreWebView2Settings': {
        "iid": 'e562e4f0-d7fa-43ac-8d71-c05150499f00', "base": 'IUnknown', "slots": 21,
        "methods": [
            ('get_IsScriptEnabled', 'HRESULT', (('out retval', 'BOOL*', 'isScriptEnabled'),)),
            ('put_IsScriptEnabled', 'HRESULT', (('in', 'BOOL', 'isScriptEnabled'),)),
            ('get_IsWebMessageEnabled', 'HRESULT', (('out retval', 'BOOL*', 'isWebMessageEnabled'),)),
            ('put_IsWebMessageEnabled', 'HRESULT', (('in', 'BOOL', 'isWebMessageEnabled'),)),
            ('get_AreDefaultScriptDialogsEnabled', 'HRESULT', (('out retval', 'BOOL*', 'areDefaultScriptDialogsEnabled'),)),
            ('put_AreDefaultScriptDialogsEnabled', 'HRESULT', (('in', 'BOOL', 'areDefaultScriptDialogsEnabled'),)),
            ('get_IsStatusBarEnabled', 'HRESULT', (('out retval', 'BOOL*', 'isStatusBarEnabled'),)),
            ('put_IsStatusBarEnabled', 'HRESULT', (('in', 'BOOL', 'isStatusBarEnabled'),)),
            ('get_AreDevToolsEnabled', 'HRESULT', (('out retval', 'BOOL*', 'areDevToolsEnabled'),)),
            ('put_AreDevToolsEnabled', 'HRESULT', (('in', 'BOOL', 'areDevToolsEnabled'),)),
            ('get_AreDefaultContextMenusEnabled', 'HRESULT', (('out retval', 'BOOL*', 'enabled'),)),
            ('put_AreDefaultContextMenusEnabled', 'HRESULT', (('in', 'BOOL', 'enabled'),)),
            ('get_AreHostObjectsAllowed', 'HRESULT', (('out retval', 'BOOL*', 'allowed'),)),
            ('put_AreHostObjectsAllowed', 'HRESULT', (('in', 'BOOL', 'allowed'),)),
            ('get_IsZoomControlEnabled', 'HRESULT', (('out retval', 'BOOL*', 'enabled'),)),
            ('put_IsZoomControlEnabled', 'HRESULT', (('in', 'BOOL', 'enabled'),)),
            ('get_IsBuiltInErrorPageEnabled', 'HRESULT', (('out retval', 'BOOL*', 'enabled'),)),
            ('put_IsBuiltInErrorPageEnabled', 'HRESULT', (('in', 'BOOL', 'enabled'),)),
        ],
    },
    'ICoreWebView2NavigationCompletedEventArgs': {
        "iid": '30d68b7d-20d9-4752-a9ca-ec8448fbb5c1', "base": 'IUnknown', "slots": 6,
        "methods": [
            ('get_IsSuccess', 'HRESULT', (('out retval', 'BOOL*', 'isSuccess'),)),
            ('get_WebErrorStatus', 'HRESULT', (('out retval', 'COREWEBVIEW2_WEB_ERROR_STATUS*', 'webErrorStatus'),)),
            ('get_NavigationId', 'HRESULT', (('out retval', 'UINT64*', 'navigationId'),)),
        ],
    },
    'ICoreWebView2WebMessageReceivedEventArgs': {
        "iid": '0f99a40c-e962-4207-9e92-e3d542eff849', "base": 'IUnknown', "slots": 6,
        "methods": [
            ('get_Source', 'HRESULT', (('out retval', 'LPWSTR*', 'value'),)),
            ('get_WebMessageAsJson', 'HRESULT', (('out retval', 'LPWSTR*', 'value'),)),
            ('TryGetWebMessageAsString', 'HRESULT', (('out retval', 'LPWSTR*', 'value'),)),
        ],
    },
    'ICoreWebView2ProcessFailedEventArgs': {
        "iid": '8155a9a4-1474-4a86-8cae-151b0fa6b8ca', "base": 'IUnknown', "slots": 4,
        "methods": [
            ('get_ProcessFailedKind', 'HRESULT', (('out retval', 'COREWEBVIEW2_PROCESS_FAILED_KIND*', 'value'),)),
        ],
    },
    'ICoreWebView2WebResourceRequestedEventArgs': {
        "iid": '453e667f-12c7-49d4-be6d-ddbe7956f57a', "base": 'IUnknown', "slots": 8,
        "methods": [
            ('get_Request', 'HRESULT', (('out retval', 'ICoreWebView2WebResourceRequest**', 'request'),)),
            ('get_Response', 'HRESULT', (('out retval', 'ICoreWebView2WebResourceResponse**', 'response'),)),
            ('put_Response', 'HRESULT', (('in', 'ICoreWebView2WebResourceResponse*', 'response'),)),
            ('GetDeferral', 'HRESULT', (('out retval', 'ICoreWebView2Deferral**', 'deferral'),)),
            ('get_ResourceContext', 'HRESULT', (('out retval', 'COREWEBVIEW2_WEB_RESOURCE_CONTEXT*', 'context'),)),
        ],
    },
    'ICoreWebView2WebResourceRequest': {
        "iid": '97055cd4-512c-4264-8b5f-e3f446cea6a5', "base": 'IUnknown', "slots": 10,
        "methods": [
            ('get_Uri', 'HRESULT', (('out retval', 'LPWSTR*', 'uri'),)),
            ('put_Uri', 'HRESULT', (('in', 'LPCWSTR', 'uri'),)),
            ('get_Method', 'HRESULT', (('out retval', 'LPWSTR*', 'method'),)),
            ('put_Method', 'HRESULT', (('in', 'LPCWSTR', 'method'),)),
            ('get_Content', 'HRESULT', (('out retval', 'IStream**', 'content'),)),
            ('put_Content', 'HRESULT', (('in', 'IStream*', 'content'),)),
            ('get_Headers', 'HRESULT', (('out retval', 'ICoreWebView2HttpRequestHeaders**', 'headers'),)),
        ],
    },
    'ICoreWebView2WebResourceResponse': {
        "iid": 'aafcc94f-fa27-48fd-97df-830ef75aaec9', "base": 'IUnknown', "slots": 10,
        "methods": [
            ('get_Content', 'HRESULT', (('out retval', 'IStream**', 'content'),)),
            ('put_Content', 'HRESULT', (('in', 'IStream*', 'content'),)),
            ('get_Headers', 'HRESULT', (('out retval', 'ICoreWebView2HttpResponseHeaders**', 'headers'),)),
            ('get_StatusCode', 'HRESULT', (('out retval', 'int*', 'statusCode'),)),
            ('put_StatusCode', 'HRESULT', (('in', 'int', 'statusCode'),)),
            ('get_ReasonPhrase', 'HRESULT', (('out retval', 'LPWSTR*', 'reasonPhrase'),)),
            ('put_ReasonPhrase', 'HRESULT', (('in', 'LPCWSTR', 'reasonPhrase'),)),
        ],
    },
    'ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler': {
        "iid": '4e8a3389-c9d8-4bd2-b6b5-124fee6cc14d', "base": 'IUnknown', "slots": 4,
        "methods": [
            ('Invoke', 'HRESULT', (('in', 'HRESULT', 'errorCode'), ('in', 'ICoreWebView2Environment*', 'result'))),
        ],
    },
    'ICoreWebView2CreateCoreWebView2ControllerCompletedHandler': {
        "iid": '6c4819f3-c9b7-4260-8127-c9f5bde7f68c', "base": 'IUnknown', "slots": 4,
        "methods": [
            ('Invoke', 'HRESULT', (('in', 'HRESULT', 'errorCode'), ('in', 'ICoreWebView2Controller*', 'result'))),
        ],
    },
    'ICoreWebView2NavigationCompletedEventHandler': {
        "iid": 'd33a35bf-1c49-4f98-93ab-006e0533fe1c', "base": 'IUnknown', "slots": 4,
        "methods": [
            ('Invoke', 'HRESULT', (('in', 'ICoreWebView2*', 'sender'), ('in', 'ICoreWebView2NavigationCompletedEventArgs*', 'args'))),
        ],
    },
    'ICoreWebView2WebMessageReceivedEventHandler': {
        "iid": '57213f19-00e6-49fa-8e07-898ea01ecbd2', "base": 'IUnknown', "slots": 4,
        "methods": [
            ('Invoke', 'HRESULT', (('in', 'ICoreWebView2*', 'sender'), ('in', 'ICoreWebView2WebMessageReceivedEventArgs*', 'args'))),
        ],
    },
    'ICoreWebView2ProcessFailedEventHandler': {
        "iid": '79e0aea4-990b-42d9-aa1d-0fcc2e5bc7f1', "base": 'IUnknown', "slots": 4,
        "methods": [
            ('Invoke', 'HRESULT', (('in', 'ICoreWebView2*', 'sender'), ('in', 'ICoreWebView2ProcessFailedEventArgs*', 'args'))),
        ],
    },
    'ICoreWebView2WebResourceRequestedEventHandler': {
        "iid": 'ab00b74c-15f1-4646-80e8-e76341d25d71', "base": 'IUnknown', "slots": 4,
        "methods": [
            ('Invoke', 'HRESULT', (('in', 'ICoreWebView2*', 'sender'), ('in', 'ICoreWebView2WebResourceRequestedEventArgs*', 'args'))),
        ],
    },
    'ICoreWebView2ExecuteScriptCompletedHandler': {
        "iid": '49511172-cc67-4bca-9923-137112f4c4cc', "base": 'IUnknown', "slots": 4,
        "methods": [
            ('Invoke', 'HRESULT', (('in', 'HRESULT', 'errorCode'), ('in', 'LPCWSTR', 'result'))),
        ],
    },
    'ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler': {
        "iid": 'b99369f3-9b11-47b5-bc6f-8e7895fcea17', "base": 'IUnknown', "slots": 4,
        "methods": [
            ('Invoke', 'HRESULT', (('in', 'HRESULT', 'errorCode'), ('in', 'LPCWSTR', 'result'))),
        ],
    },
}
