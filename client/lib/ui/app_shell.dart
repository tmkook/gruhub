import 'package:flutter/material.dart';

import '../services/ws_client_service.dart';
import 'browser_page.dart';
import 'home_page.dart';
import 'settings_page.dart';
import 'theme.dart';

class AppShell extends StatefulWidget {
  const AppShell({super.key, required this.client});

  final WsClientService client;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  static const _titles = ['首页', '设置'];

  int _tabIndex = 0;

  @override
  void initState() {
    super.initState();
    widget.client.addListener(_onClientChanged);
  }

  @override
  void dispose() {
    widget.client.removeListener(_onClientChanged);
    super.dispose();
  }

  void _onClientChanged() {
    if (widget.client.authRejectedNeedsSettings) {
      widget.client.consumeAuthRejectedFlag();
      if (mounted && _tabIndex != 1) {
        setState(() => _tabIndex = 1);
      }
    }
  }

  void _selectTab(int index) {
    setState(() => _tabIndex = index);
  }

  Future<void> _openBrowser(int? accountId) async {
    await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => BrowserPage(
          client: widget.client,
          accountId: accountId,
        ),
      ),
    );
  }

  Future<void> _logout() async {
    await widget.client.signOut();
  }

  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width;
    final isMobile = width < 640;

    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: EdgeInsets.fromLTRB(
            isMobile ? 16 : 24,
            isMobile ? 14 : 22,
            isMobile ? 16 : 24,
            14,
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                _titles[_tabIndex],
                style: TextStyle(
                  fontSize: isMobile ? 19 : 21,
                  fontWeight: FontWeight.w700,
                  letterSpacing: -0.3,
                ),
              ),
              StatusBadge(
                text: widget.client.connectionText,
                tone: widget.client.connectionTone,
              ),
            ],
          ),
        ),
        Expanded(
          child: Padding(
            padding: EdgeInsets.symmetric(horizontal: isMobile ? 16 : 24),
            child: IndexedStack(
              index: _tabIndex,
              children: [
                HomePage(
                  client: widget.client,
                  onOpenBrowser: _openBrowser,
                ),
                SettingsPage(
                  client: widget.client,
                  onLogout: _logout,
                ),
              ],
            ),
          ),
        ),
      ],
    );

    if (isMobile) {
      return Scaffold(
        body: SafeArea(bottom: false, child: body),
        bottomNavigationBar: Container(
          decoration: const BoxDecoration(
            color: GruPayColors.surface,
            border: Border(top: BorderSide(color: GruPayColors.border)),
          ),
          child: NavigationBar(
            height: 58,
            backgroundColor: GruPayColors.surface,
            indicatorColor: GruPayColors.primarySoft,
            selectedIndex: _tabIndex,
            onDestinationSelected: _selectTab,
            destinations: const [
              NavigationDestination(
                icon: Icon(Icons.home_outlined),
                selectedIcon: Icon(Icons.home, color: GruPayColors.primary),
                label: '首页',
              ),
              NavigationDestination(
                icon: Icon(Icons.tune_outlined),
                selectedIcon: Icon(Icons.tune, color: GruPayColors.primary),
                label: '设置',
              ),
            ],
          ),
        ),
      );
    }

    return Scaffold(
      body: Row(
        children: [
          Container(
            width: 164,
            decoration: const BoxDecoration(
              color: GruPayColors.surface,
              border: Border(right: BorderSide(color: GruPayColors.border)),
            ),
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _SidebarNavButton(
                  icon: Icons.home_outlined,
                  label: '首页',
                  selected: _tabIndex == 0,
                  onTap: () => _selectTab(0),
                ),
                const SizedBox(height: 4),
                _SidebarNavButton(
                  icon: Icons.tune_outlined,
                  label: '设置',
                  selected: _tabIndex == 1,
                  onTap: () => _selectTab(1),
                ),
              ],
            ),
          ),
          Expanded(child: body),
        ],
      ),
    );
  }
}

class _SidebarNavButton extends StatelessWidget {
  const _SidebarNavButton({
    required this.icon,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: selected ? GruPayColors.primarySoft : Colors.transparent,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(
          children: [
            Icon(
              icon,
              size: 18,
              color: selected ? GruPayColors.primary : GruPayColors.muted,
            ),
            const SizedBox(width: 10),
            Text(
              label,
              style: TextStyle(
                fontSize: 14,
                fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                color: selected ? GruPayColors.primary : GruPayColors.muted,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
