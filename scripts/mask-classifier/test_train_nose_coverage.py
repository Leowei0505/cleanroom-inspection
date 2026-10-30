import unittest

import numpy as np

from train_nose_coverage import evaluate_nested_group_cv, fit_logistic


class NoseCoverageTrainingTests(unittest.TestCase):
    def test_grouped_nested_cv_holds_out_whole_people(self):
        records=[]
        vectors=[]
        for group,label in [('p1',1),('p2',1),('p3',1),('n1',0),('n2',0),('n3',0)]:
            for index in range(2):
                records.append({'group':group,'label':label,'sourceId':f'{group}-{index}',
                                'relativePath':f'{group}/{index}.jpg','sha256':f'{group}{index}'})
                vectors.append(np.array([label*2-1,index/10,0.1],dtype=np.float64))
        predictions, folds=evaluate_nested_group_cv(records,np.stack(vectors))
        self.assertEqual(len(predictions),len(records))
        self.assertEqual({p['personGroup'] for p in predictions},{'p1','p2','p3','n1','n2','n3'})
        for fold in folds:
            held=fold['heldOutPersonGroup']
            self.assertTrue(all(p['outerHeldOutGroup']==held for p in predictions if p['personGroup']==held))
            self.assertIn(fold['selectedL2'],{100.0,10.0,1.0,0.1,0.01})

    def test_logistic_head_returns_finite_dimensions(self):
        x=np.array([[-1.0,0.0],[1.0,0.0],[-0.9,0.1],[0.9,0.1]])
        y=np.array([0.0,1.0,0.0,1.0])
        weights,bias=fit_logistic(x,y,1.0)
        self.assertEqual(weights.shape,(2,))
        self.assertTrue(np.isfinite(weights).all())
        self.assertTrue(np.isfinite(bias))


if __name__=='__main__':
    unittest.main()
