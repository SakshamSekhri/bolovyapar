import { StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, type } from '../theme/tokens';

const labels: Record<string,string> = {
  draft:'Draft',confirmed:'Confirmed',invoiced:'Invoiced',
  unpaid:'Unpaid',partial:'Part paid',paid:'Paid',
  pending:'Pending',active:'Connected',rejected:'Declined'
};

export function StatusPill({status}:{status:string}) {
  const positive=['invoiced','paid','active'].includes(status);
  const attention=['unpaid','rejected'].includes(status);
  return <View style={[styles.pill,positive?styles.positive:attention?styles.attention:styles.neutral]}>
    <Text style={[styles.label,positive?styles.positiveText:attention?styles.attentionText:styles.neutralText]}>
      {labels[status]??status}
    </Text>
  </View>;
}

const styles=StyleSheet.create({
  pill:{alignSelf:'flex-start',borderRadius:radius.sm,paddingHorizontal:spacing.md,paddingVertical:spacing.xs,minHeight:28,justifyContent:'center'},
  label:{fontSize:type.caption,fontWeight:'800'},
  positive:{backgroundColor:colors.primarySoft},positiveText:{color:colors.primaryDark},
  attention:{backgroundColor:colors.errorSoft},attentionText:{color:colors.error},
  neutral:{backgroundColor:'#E9EFEE'},neutralText:{color:colors.ink}
});
