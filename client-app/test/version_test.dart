import 'package:flutter_test/flutter_test.dart';
import 'package:grupay_client/services/local_client_controller.dart';

void main() {
  test('版本优先于构建号，同版本按数字比较构建号', () {
    final compare = LocalClientController.compareVersion;
    expect(compare('1.0.0+10', '1.0.0+9'), 1);
    expect(compare('1.0.0+10', '1.0.1+1'), -1);
    expect(compare('1.0.0+10', 'v1.0.0+10'), 0);
    expect(compare('1.0.0+1', '1.0.0'), 1);
  });
}
